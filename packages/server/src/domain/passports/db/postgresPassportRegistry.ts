import type { RegistrationStatus, RegistryEnvironment } from '@hyllahq/api-types/passportRegistry';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type { LotDb } from '../../lots/db/lotsDatabase';
import { NO_REGISTRATIONS } from './noRegistrations';
import type {
  PassportRegistrationDb,
  PassportRegistryDatabase,
  PassportRegistryDb,
  RegistrationFilter,
  RegistrationOutcome,
  RegistrySubmissionDb
} from './passportRegistryDatabase';

type RegistrationRow = Omit<PassportRegistrationDb, 'problems'> & { problems: string };

const toRegistration = (row: RegistrationRow): PassportRegistrationDb => ({
  ...row,
  problems: JSON.parse(row.problems) as PassportRegistrationDb['problems']
});

export class PostgresPassportRegistryDatabase
  extends PostgresDatabaseBase
  implements PassportRegistryDatabase
{
  async getRegistry(workspaceId: string, channelCode: string) {
    const rows = await this.sql<PassportRegistryDb[]>`
      SELECT * FROM passport_registry
      WHERE workspace_id = ${workspaceId} AND channel_code = ${channelCode}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async listRegistries() {
    return await this.sql<PassportRegistryDb[]>`
      SELECT * FROM passport_registry ORDER BY workspace_id, channel_code
    `.catch(normalizePostgresError);
  }

  async saveRegistry(registry: PassportRegistryDb) {
    await this.sql`
      INSERT INTO passport_registry ${this.sql(registry)}
      ON CONFLICT (workspace_id, channel_code) DO UPDATE SET
        environment = EXCLUDED.environment,
        registrant = EXCLUDED.registrant,
        client_id = EXCLUDED.client_id,
        key_id = EXCLUDED.key_id,
        key_public = EXCLUDED.key_public,
        key_secret = EXCLUDED.key_secret,
        key_created_at = EXCLUDED.key_created_at,
        next_key_id = EXCLUDED.next_key_id,
        next_key_public = EXCLUDED.next_key_public,
        next_key_secret = EXCLUDED.next_key_secret,
        next_key_created_at = EXCLUDED.next_key_created_at,
        auto_since = EXCLUDED.auto_since,
        connected_at = EXCLUDED.connected_at,
        connection_error = EXCLUDED.connection_error,
        updated_at = EXCLUDED.updated_at
    `.catch(normalizePostgresError);
  }

  async listItemRegistrations(
    workspaceId: string,
    environment: RegistryEnvironment,
    itemIds: readonly string[]
  ) {
    if (itemIds.length === 0) return [];
    const rows = await this.sql<RegistrationRow[]>`
      SELECT * FROM passport_registration
      WHERE workspace_id = ${workspaceId} AND environment = ${environment}
        AND item_id IN ${this.sql([...itemIds])}
    `.catch(normalizePostgresError);
    return rows.map(toRegistration);
  }

  async listRegistrations(
    workspaceId: string,
    channelCode: string,
    environment: RegistryEnvironment,
    filter: RegistrationFilter
  ) {
    const rows = await this.sql<RegistrationRow[]>`
      SELECT * FROM passport_registration
      WHERE workspace_id = ${workspaceId} AND channel_code = ${channelCode}
        AND environment = ${environment}
        ${filter.record_id === undefined ? this.sql`` : this.sql`AND record_id = ${filter.record_id}`}
        ${filter.status === undefined ? this.sql`` : this.sql`AND status = ${filter.status}`}
        ${filter.after === undefined ? this.sql`` : this.sql`AND id > ${filter.after}`}
      ORDER BY id LIMIT ${filter.limit}
    `.catch(normalizePostgresError);
    return rows.map(toRegistration);
  }

  async countRegistrations(
    workspaceId: string,
    channelCode: string,
    environment: RegistryEnvironment
  ) {
    const rows = await this.sql<{ status: RegistrationStatus; n: number }[]>`
      SELECT status, COUNT(*)::int AS n FROM passport_registration
      WHERE workspace_id = ${workspaceId} AND channel_code = ${channelCode}
        AND environment = ${environment}
      GROUP BY status
    `.catch(normalizePostgresError);
    return {
      ...NO_REGISTRATIONS,
      ...Object.fromEntries(rows.map(({ status, n }) => [status, n]))
    };
  }

  async listUnregisteredItems(
    workspaceId: string,
    environment: RegistryEnvironment,
    filter: Parameters<PassportRegistryDatabase['listUnregisteredItems']>[2]
  ) {
    return await this.sql<LotDb[]>`
      SELECT l.* FROM lot l
      LEFT JOIN passport_registration r
        ON r.workspace_id = l.workspace_id AND r.environment = ${environment} AND r.item_id = l.id
      WHERE l.workspace_id = ${workspaceId} AND l.kind = 'serial' AND l.status = 'active'
        AND (r.id IS NULL ${filter.retry ? this.sql`OR r.status IN ('not_ready', 'failed')` : this.sql``})
        ${filter.record_id === undefined ? this.sql`` : this.sql`AND l.entity_id = ${filter.record_id}`}
        ${filter.since === undefined ? this.sql`` : this.sql`AND l.created_at >= ${filter.since}`}
        ${filter.after === undefined ? this.sql`` : this.sql`AND l.id > ${filter.after}`}
      ORDER BY l.id LIMIT ${filter.limit}
    `.catch(normalizePostgresError);
  }

  async queueRegistration(registration: PassportRegistrationDb) {
    const result = await this.sql`
      INSERT INTO passport_registration
        (id, workspace_id, channel_code, environment, record_id, item_id, serial, identifier,
         status, created_at, updated_at)
      VALUES (${registration.id}, ${registration.workspace_id}, ${registration.channel_code},
        ${registration.environment}, ${registration.record_id}, ${registration.item_id},
        ${registration.serial}, ${registration.identifier}, 'queued', ${registration.created_at},
        ${registration.updated_at})
      ON CONFLICT (workspace_id, environment, item_id) DO UPDATE SET
        channel_code = EXCLUDED.channel_code, record_id = EXCLUDED.record_id,
        serial = EXCLUDED.serial, identifier = EXCLUDED.identifier, status = 'queued',
        problems = '[]', submission_id = NULL, updated_at = EXCLUDED.updated_at
      WHERE passport_registration.status IN ('not_ready', 'failed')
    `.catch(normalizePostgresError);
    return result.count > 0;
  }

  async requeueNotReady(
    workspaceId: string,
    channelCode: string,
    environment: RegistryEnvironment,
    before: Date,
    at: Date
  ) {
    const result = await this.sql`
      UPDATE passport_registration SET status = 'queued', updated_at = ${at}
      WHERE workspace_id = ${workspaceId} AND channel_code = ${channelCode}
        AND environment = ${environment} AND status = 'not_ready' AND updated_at < ${before}
    `.catch(normalizePostgresError);
    return result.count;
  }

  async claimRegistration(id: string, submissionId: string, identifier: string, at: Date) {
    const result = await this.sql`
      UPDATE passport_registration
      SET status = 'submitted', submission_id = ${submissionId}, identifier = ${identifier},
          problems = '[]', updated_at = ${at}
      WHERE id = ${id} AND status = 'queued'
    `.catch(normalizePostgresError);
    return result.count > 0;
  }

  async settleRegistration(
    id: string,
    from: RegistrationStatus,
    outcome: RegistrationOutcome,
    at: Date
  ) {
    const result = await this.sql`
      UPDATE passport_registration
      SET status = ${outcome.status}, registration_id = ${outcome.registration_id ?? null},
          problems = ${JSON.stringify(outcome.problems ?? [])},
          submission_id = ${outcome.submission_id ?? null},
          registered_at = ${outcome.registered_at ?? null}, updated_at = ${at}
      WHERE id = ${id} AND status = ${from}
    `.catch(normalizePostgresError);
    return result.count > 0;
  }

  async listSubmissionRegistrations(submissionId: string) {
    const rows = await this.sql<RegistrationRow[]>`
      SELECT * FROM passport_registration WHERE submission_id = ${submissionId} ORDER BY id
    `.catch(normalizePostgresError);
    return rows.map(toRegistration);
  }

  async createSubmission(submission: RegistrySubmissionDb) {
    await this.sql`
      INSERT INTO passport_registry_submission ${this.sql(submission)}
    `.catch(normalizePostgresError);
  }

  async getSubmission(id: string) {
    const rows = await this.sql<RegistrySubmissionDb[]>`
      SELECT * FROM passport_registry_submission WHERE id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async listOpenSubmissions(workspaceId: string, channelCode: string) {
    return await this.sql<RegistrySubmissionDb[]>`
      SELECT * FROM passport_registry_submission
      WHERE workspace_id = ${workspaceId} AND channel_code = ${channelCode}
        AND status IN ('sending', 'processing')
      ORDER BY created_at, id
    `.catch(normalizePostgresError);
  }

  async updateSubmission(
    submission: RegistrySubmissionDb,
    from: Pick<RegistrySubmissionDb, 'status' | 'idempotency_key' | 'polls'>
  ) {
    const result = await this.sql`
      UPDATE passport_registry_submission
      SET idempotency_key = ${submission.idempotency_key}, body = ${submission.body},
          status = ${submission.status}, task_id = ${submission.task_id},
          attempt = ${submission.attempt}, polls = ${submission.polls},
          updated_at = ${submission.updated_at}
      WHERE id = ${submission.id} AND status = ${from.status}
        AND idempotency_key = ${from.idempotency_key} AND polls = ${from.polls}
    `.catch(normalizePostgresError);
    return result.count > 0;
  }
}
