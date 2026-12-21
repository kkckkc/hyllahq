import { parseScopeKey } from '../values/valueScope';
import { isDeepStrictEqual } from 'node:util';
import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import { z } from 'zod';
import type { DatabaseAdapter } from '../../db/database';
import type {
  ConnectorContext,
  ConnectorRecord,
  PluginConnector,
  PulledRecord
} from '../../plugins/connectors';
import { findConnector } from '../../plugins/extensions';
import {
  type ExternalConnectorEnv,
  isExternalConnector,
  loadExternalConnector
} from '../externalConnectors/externalConnector';
import { loadExternalConnectorConfig } from '../../config';
import { type ChangeSetHandle, openChangeSet } from '../history/historyService';
import type { JobContext, JobDefinition } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import type { JobRecordErrorInput } from '../jobs/db/jobsDatabase';
import { findRecord } from '../records/bulkRead';
import { removeValue, setValue, ValueError, type WriteContext } from '../values/valueService';
import { toApi, toStored } from '../values/valuesOrpc';

export const CONNECTOR_JOB_TYPE = 'connector_run';

/** How many records one call of `push` gets. */
export const PUSH_CHUNK_RECORDS = 100;

export const connectorPayloadSchema = z.object({
  connector: z.string(),
  direction: z.enum(['push', 'pull']),
  /** The bundle an external connector runs, fixed when the run is queued so that retries use it */
  bundle_id: z.string().optional()
});

export type ConnectorPayload = z.infer<typeof connectorPayloadSchema>;

type PushCheckpoint = { after: string | null };
type PullCheckpoint = { cursor: unknown; done: boolean };

const toConnectorRecords = async (
  db: DatabaseAdapter,
  workspaceId: string,
  ids: string[],
  codes: ReadonlyMap<string, string>
): Promise<ConnectorRecord[]> => {
  const identifiers = Map.groupBy(
    await db.externalIdentifiers.listForEntities(workspaceId, ids),
    identifier => identifier.entity_id
  );
  const records: ConnectorRecord[] = [];
  for (const id of ids) {
    const entity = await db.entities.getEntity(workspaceId, id);
    if (!entity) continue;
    const resolved = (await db.values.getResolved(workspaceId, id)) ?? {};
    records.push({
      id,
      status: entity.status,
      identifiers: (identifiers.get(id) ?? []).map(identifier => ({
        system: identifier.system,
        id: identifier.id
      })),
      values: Object.entries(resolved).flatMap(([attributeId, byScope]) => {
        const attribute = codes.get(attributeId);
        if (attribute === undefined) return [];
        return Object.entries(byScope).map(([scope, value]) => {
          const { locale, catalog, channel } = parseScopeKey(scope);
          return {
            attribute,
            locale: toApi(locale),
            catalog: toApi(catalog),
            channel: toApi(channel),
            value
          };
        });
      })
    });
  }
  return records;
};

const push = async (
  db: DatabaseAdapter,
  job: JobContext<ConnectorPayload>,
  connector: Required<Pick<PluginConnector, 'push'>>,
  context: ConnectorContext
) => {
  const { workspaceId } = context;
  const codes = new Map(
    (await db.attributes.listAttributes(workspaceId, false)).map(a => [a.id, a.code])
  );
  let after = (job.checkpoint as PushCheckpoint | null)?.after ?? null;
  for (;;) {
    job.signal.throwIfAborted();
    const ids = await db.entities.listEntityIdsAfter(workspaceId, {}, after, PUSH_CHUNK_RECORDS);
    if (ids.length === 0) return;
    const records = await toConnectorRecords(db, workspaceId, ids, codes);
    const outcome = await connector.push(records, context);
    // A push that reports nothing was accepted whole
    const rejected = (outcome?.results ?? []).filter(result => result.status === 'error');
    after = ids.at(-1)!;
    await job.commitChunk(async () => ({
      done: ids.length,
      changed: ids.length - rejected.length,
      failed: rejected.length,
      errors: rejected.map(result => ({
        entity_id: result.id,
        field: null,
        code: 'rejected',
        message: result.message ?? 'The connector refused the record',
        record_ref: result.id,
        record_key: null
      })),
      checkpoint: { after } satisfies PushCheckpoint
    }));
  }
};

type Problem = Omit<JobRecordErrorInput, 'record_ref' | 'record_key'>;

/** Writes the values of one pulled record as one version; refused values are reported. */
const writeRecord = async (
  tx: DatabaseAdapter,
  write: Omit<WriteContext, 'lazyChangeSet'>,
  source: string,
  record: PulledRecord,
  attributeIds: ReadonlyMap<string, string>
) => {
  const problems: Problem[] = [];
  const entity = await findRecord(tx, write.workspaceId, record.match);
  if (!entity) {
    problems.push({ entity_id: null, field: null, code: 'not_found', message: 'Record not found' });
    return { changed: false, problems };
  }

  let changeSet: ChangeSetHandle | undefined;
  const context: WriteContext = {
    ...write,
    lazyChangeSet: async on => {
      changeSet ??= await openChangeSet(on, {
        workspaceId: write.workspaceId,
        actor: write.actor ?? null,
        token: null,
        job: write.job ?? null,
        source,
        message: null
      });
      return changeSet;
    }
  };
  for (const { attribute, locale = '*', catalog = '*', channel = '*', value } of record.values) {
    const field = `${attribute}:${locale}:${catalog}:${channel}`;
    try {
      const attributeId = attributeIds.get(attribute);
      if (attributeId === undefined) throw new ValueError(`Attribute '${attribute}' not found`);
      const address = {
        entityId: entity.id,
        attributeId,
        locale: toStored(locale),
        catalog: toStored(catalog),
        channel: toStored(channel),
        source
      };
      if (value === null) await removeValue(tx, context, address);
      else await setValue(tx, context, address, value, { skipUnchanged: true });
    } catch (error) {
      if (!(error instanceof ValueError || error instanceof AttributeValueError)) throw error;
      problems.push({ entity_id: entity.id, field, code: 'invalid_value', message: error.message });
    }
  }
  return { changed: changeSet !== undefined, problems };
};

const refOf = ({ match }: PulledRecord) =>
  'id' in match ? match.id : `${match.identifier.system}:${match.identifier.id}`;

const pull = async (
  job: JobContext<ConnectorPayload>,
  connector: Required<Pick<PluginConnector, 'pull'>>,
  context: ConnectorContext
) => {
  const { workspaceId } = context;
  const source = `import:${job.payload.connector}`;
  let state = (job.checkpoint as PullCheckpoint | null) ?? { cursor: null, done: false };

  while (!state.done) {
    job.signal.throwIfAborted();
    const page = await connector.pull(state.cursor, context);
    const next: PullCheckpoint = { cursor: page.cursor ?? null, done: page.done };
    // A connector that does not move on would be asked for the same page for ever
    if (!next.done && isDeepStrictEqual(next.cursor, state.cursor)) {
      throw new PermanentJobError('The connector returned the cursor it was given');
    }
    await job.commitChunk(async tx => {
      const attributeIds = new Map(
        (await tx.attributes.listAttributes(workspaceId, false)).map(a => [a.code, a.id])
      );
      const errors: JobRecordErrorInput[] = [];
      let changed = 0;
      let failed = 0;
      for (const record of page.records) {
        const outcome = await writeRecord(
          tx,
          { workspaceId, actor: job.createdBy, job: job.runId },
          source,
          record,
          attributeIds
        );
        if (outcome.problems.length > 0) failed++;
        else if (outcome.changed) changed++;
        errors.push(
          ...outcome.problems.map(problem => ({
            ...problem,
            record_ref: refOf(record),
            record_key: null
          }))
        );
      }
      return {
        done: page.records.length,
        changed,
        failed,
        unchanged: page.records.length - changed - failed,
        errors,
        checkpoint: next
      };
    });
    state = next;
  }
};

/**
 * Runs a connector of a plugin in a workspace. The connector is called outside transactions, so a
 * push that fails is sent again from the last committed records, and a pull continues from the
 * cursor of the last committed page.
 */
export const createConnectorJob = (
  db: DatabaseAdapter,
  external: ExternalConnectorEnv = { config: loadExternalConnectorConfig({}) }
): JobDefinition<ConnectorPayload> => ({
  type: CONNECTOR_JOB_TYPE,
  payloadSchema: connectorPayloadSchema,
  handler: async job => {
    const { connector: code, direction } = job.payload;
    if (job.workspaceId === null) throw new PermanentJobError('The run has no workspace');
    let connector: PluginConnector;
    let config: unknown;
    if (isExternalConnector(code)) {
      const loaded = await loadExternalConnector(
        db,
        external,
        job.workspaceId,
        code,
        job.payload.bundle_id
      );
      connector = loaded.connector;
      config = loaded.config;
    } else {
      const found = findConnector(code);
      if (!found) throw new PermanentJobError(`The connector '${code}' is not installed`);
      connector = found.item;
      config = found.config;
    }
    const context: ConnectorContext = {
      config,
      workspaceId: job.workspaceId,
      signal: job.signal
    };
    if (direction === 'push' && connector.push) {
      await push(db, job, { push: connector.push.bind(connector) }, context);
    } else if (direction === 'pull' && connector.pull) {
      await pull(job, { pull: connector.pull.bind(connector) }, context);
    } else {
      throw new PermanentJobError(`The connector '${code}' cannot ${direction}`);
    }
    return null;
  }
});
