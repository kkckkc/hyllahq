import { requireDirectWrite } from '../changePolicy/changePolicyService';
import { requireUnmerged } from '../merges/mergedRecords';
import type { Access } from '@hyllahq/api-types/permissions';
import {
  BULK_RESULT_STATUSES,
  type BulkChange,
  type BulkRecord,
  type BulkResult
} from '@hyllahq/api-types/recordsContract';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import { refreshCompleteness } from '../completeness/completenessService';
import { createRecord, type RecordWriter, requireEditableCatalogs } from '../entities/createEntity';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { recordEntityEvent } from '../entities/entityAudit';
import { identifierChange } from '../externalIdentifiers/identifierHistory';
import {
  orIdentifierProblem,
  requireIdentifierType
} from '../externalIdentifiers/identifierService';
import { type ChangeSetHandle, openChangeSet, recordHistory } from '../history/historyService';
import { toStored } from '../values/valuesOrpc';
import {
  keyOf as candidateKey,
  removeValue,
  setValue,
  ValueError,
  type WriteContext,
  subtree
} from '../values/valueService';
import { groupsByAttribute, requireRecordRight, rightOnRecord } from '../workspace/recordAccess';
import { findRecord } from './bulkRead';
import { onArchived } from '../listings/onArchived';

type Outcome = Pick<BulkResult, 'status' | 'id' | 'changes'>;

type ValueWriter = RecordWriter & {
  changeSet?: ChangeSetHandle;
  /** When applying a proposal, the version identifies the approver and the values retain their author. */
  valueProvenance?: Required<Pick<WriteContext, 'actor' | 'token'>>;
};

/** Thrown to roll back what a dry run wrote; carries the outcome out of the transaction. */
class DryRunRollback extends Error {
  constructor(readonly outcome: Outcome) {
    super('dry run');
  }
}

const notFound = (message: string) => new ORPCError('NOT_FOUND', { message });

/** The error codes of a result, from the API error a record failed with. */
const ERROR_CODES: Record<string, string> = {
  NOT_FOUND: 'not_found',
  FORBIDDEN: 'forbidden',
  BAD_REQUEST: 'invalid',
  CONFLICT: 'conflict'
};

const keyOf = (value: BulkRecord['values'][number]) =>
  `${value.attribute_id}:${value.locale}:${value.catalog}:${value.channel}`;

/** Holds every value of the record to what the writer may change, before anything is written. */
const requireValueRights = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  entityId: string,
  values: BulkRecord['values'],
  groups: Map<string, string[]>
) => {
  for (const value of values) {
    requireDirectWrite(access, groups.get(value.attribute_id) ?? []);
    await requireRecordRight(db, access, workspace, entityId, 'data.edit', true, {
      locale: toStored(value.locale),
      catalog: toStored(value.catalog),
      channel: toStored(value.channel),
      attributeGroups: groups.get(value.attribute_id) ?? []
    });
  }
};

/**
 * Sets the status and values of a record that exists, as one version, leaving out what is
 * unchanged; nothing is recorded when nothing changes. A value that is rejected rolls the record
 * back and is reported with the others in `field_errors`.
 */
const updateRecord = async (
  db: DatabaseAdapter,
  writer: ValueWriter,
  current: EntityDb,
  record: BulkRecord,
  dryRun: boolean
): Promise<Outcome> => {
  const changes: BulkChange[] = [];
  const changed = await db.core.transaction(async tx => {
    let changeSet: ChangeSetHandle | undefined;
    const lazyChangeSet = async (inner: DatabaseAdapter) => {
      changeSet ??= writer.changeSet ?? (await openChangeSet(inner, writer));
      return changeSet;
    };

    if (record.status !== undefined && record.status !== current.status) {
      const updated: EntityDb = {
        ...current,
        status: record.status,
        updated_at: new Date()
      };
      await tx.entities.updateEntity(updated);
      if (updated.status === 'archived') {
        await onArchived(tx, current.workspace_id, current.id, writer.actor);
      }
      await recordEntityEvent(
        tx,
        { ...writer, changeSet: await lazyChangeSet(tx) },
        'update',
        current,
        updated
      );
    }

    const context: WriteContext = {
      workspaceId: writer.workspaceId,
      ...(writer.valueProvenance ?? { actor: writer.actor, token: writer.token ?? null }),
      ...(writer.job === undefined ? {} : { job: writer.job }),
      ...(writer.source === undefined ? {} : { changeSource: writer.source }),
      ...(writer.message === undefined ? {} : { message: writer.message }),
      lazyChangeSet
    };
    const fieldErrors: Record<string, string> = {};
    for (const value of record.values) {
      const address = {
        entityId: current.id,
        attributeId: value.attribute_id,
        locale: toStored(value.locale),
        catalog: toStored(value.catalog),
        channel: toStored(value.channel),
        source: 'ui'
      };
      try {
        const before = dryRun
          ? ((await tx.values.getCandidate(candidateKey(writer.workspaceId, address)))?.value ??
            null)
          : null;
        const didChange =
          value.value === null
            ? await removeValue(tx, context, address)
            : await setValue(tx, context, address, value.value, { skipUnchanged: true });
        if (dryRun && didChange !== false) {
          changes.push({
            attribute_id: value.attribute_id,
            locale: value.locale,
            catalog: value.catalog,
            channel: value.channel,
            before,
            after: value.value
          });
        }
      } catch (error) {
        if (!(error instanceof ValueError || error instanceof AttributeValueError)) throw error;
        fieldErrors[keyOf(value)] = error.message;
      }
    }
    const messages = Object.values(fieldErrors);
    if (messages.length > 0) {
      throw new ORPCError('BAD_REQUEST', {
        message: messages.join('. '),
        data: { field_errors: fieldErrors }
      });
    }
    return changeSet !== undefined;
  });
  return {
    status: changed ? 'updated' : 'unchanged',
    id: current.id,
    ...(dryRun ? { changes } : {})
  };
};

/** Creates the record a match names, attaching the identifier it was matched by. */
const createMatched = async (
  db: DatabaseAdapter,
  writer: RecordWriter,
  access: Access,
  record: BulkRecord,
  create: NonNullable<BulkRecord['create']>,
  dryRun: boolean
): Promise<Outcome> => {
  const { match } = record;
  if ('id' in match) {
    throw new ORPCError('BAD_REQUEST', {
      message: 'A record is created only when matched by an identifier; no record has that id'
    });
  }
  const workspace = writer.workspaceId;
  let parentId: string | null = null;
  if (create.parent === undefined) {
    requireEditableCatalogs(access, create);
  } else {
    const parent = await findRecord(db, workspace, create.parent);
    if (parent === null) throw notFound('Parent not found');
    // As for a variant created on its own: the writer must be able to change the parent
    await requireRecordRight(db, access, workspace, parent.id, 'data.edit', true);
    parentId = parent.id;
    if (create.catalog_codes.length > 0) requireEditableCatalogs(access, create);
  }

  const { system, id } = match.identifier;
  const created = await createRecord(
    db,
    writer,
    {
      entity_type_id: create.entity_type_id,
      family_id: create.family_id,
      parent_id: parentId,
      variant_definition_id: create.variant_definition_id,
      axis_values: create.axis_values,
      status: record.status ?? create.status,
      catalog_codes: create.catalog_codes,
      values: record.values.filter(value => value.value !== null)
    },
    async (tx, changeSet, entity) => {
      await orIdentifierProblem(
        requireIdentifierType(tx, workspace, entity.entity_type_id, system, id)
      );
      try {
        await tx.externalIdentifiers.add({
          workspace_id: workspace,
          system,
          id,
          entity_id: entity.id,
          created_at: entity.created_at
        });
      } catch (error) {
        if (error instanceof DatabaseError && error.code === 'unique') {
          throw new ORPCError('CONFLICT', {
            message: `Identifier is already in use in system ${system}`
          });
        }
        throw error;
      }
      await recordHistory(tx, changeSet, [identifierChange(entity.id, system, id, false)]);
    },
    access
  );
  return {
    status: 'created',
    id: created.id,
    ...(dryRun
      ? {
          changes: record.values
            .filter(value => value.value !== null)
            .map(value => ({
              attribute_id: value.attribute_id,
              locale: value.locale,
              catalog: value.catalog,
              channel: value.channel,
              before: null,
              after: value.value
            }))
        }
      : {})
  };
};

const writeRecord = async (
  db: DatabaseAdapter,
  writer: RecordWriter,
  access: Access,
  record: BulkRecord,
  groups: Map<string, string[]>,
  dryRun: boolean
): Promise<Outcome> => {
  const workspace = writer.workspaceId;
  const current = await findRecord(db, workspace, record.match);
  // A record the writer cannot see is missing to them, as everywhere else
  const visible =
    current !== null &&
    (await rightOnRecord(db, access, workspace, current.id, 'data.view')) === 'allowed';

  if (visible) {
    if (record.status !== undefined && record.status !== current.status) {
      await requireRecordRight(db, access, workspace, current.id, 'data.edit', true);
      if (record.status === 'archived') {
        for (const id of await subtree(db, workspace, current.id)) {
          await requireRecordRight(db, access, workspace, id, 'data.edit', true);
        }
      }
    }
    await requireValueRights(db, access, workspace, current.id, record.values, groups);
    const outcome = await updateRecord(db, writer, current, record, dryRun);
    if (outcome.status === 'updated') await refreshCompleteness(db, workspace, current.id);
    return outcome;
  }
  if (current === null && record.create !== undefined) {
    const outcome = await createMatched(db, writer, access, record, record.create, dryRun);
    await refreshCompleteness(db, workspace, outcome.id!);
    return outcome;
  }
  if (current === null && 'id' in record.match) {
    await requireUnmerged(db, access, workspace, record.match.id);
  }
  throw notFound('No record matches');
};

/**
 * Sets values on a record that exists, as one version, without checking what the writer may do:
 * the caller has done that. A dry run rolls everything back and returns the changes it would make.
 * Values that are refused fail the call with 400 and `field_errors` (keyed
 * `attribute_id:locale:catalog:channel`), and nothing is written.
 */
export const writeValues = async (
  db: DatabaseAdapter,
  writer: ValueWriter,
  entityId: string,
  values: BulkRecord['values'],
  dryRun: boolean
): Promise<Outcome> => {
  const apply = async (inner: DatabaseAdapter, rehearsal: boolean) => {
    const current = await inner.entities.getEntity(writer.workspaceId, entityId);
    if (current === null) throw notFound('No record matches');
    const outcome = await updateRecord(
      inner,
      writer,
      current,
      { match: { id: entityId }, values },
      rehearsal
    );
    if (!rehearsal && outcome.status === 'updated') {
      await refreshCompleteness(inner, writer.workspaceId, entityId);
    }
    return outcome;
  };
  if (!dryRun) return db.core.transaction(tx => apply(tx, false));
  // In a savepoint, so that this can run inside the transaction of a caller that goes on
  return db.core.transaction(async tx => {
    try {
      return await tx.core.savepoint(async inner => {
        throw new DryRunRollback(await apply(inner, true));
      });
    } catch (error) {
      if (error instanceof DryRunRollback) return error.outcome;
      throw error;
    }
  });
};

/**
 * Runs the write of one record and, for a dry run, rolls everything it did back, so the checks
 * are the real ones and nothing is saved. Inner transactions join the outer one.
 */
const writeOrRehearse = async (
  db: DatabaseAdapter,
  writer: RecordWriter,
  access: Access,
  record: BulkRecord,
  groups: Map<string, string[]>,
  dryRun: boolean
): Promise<Outcome> => {
  if (!dryRun) return writeRecord(db, writer, access, record, groups, false);
  try {
    await db.core.transaction(async tx => {
      throw new DryRunRollback(await writeRecord(tx, writer, access, record, groups, true));
    });
  } catch (error) {
    if (error instanceof DryRunRollback) return error.outcome;
    throw error;
  }
  throw new Error('unreachable');
};

/**
 * Creates or updates the records in order, each on its own: what fails is reported with the
 * record and the rest go on. A record matched by id or identifier is updated; one that matches
 * nothing is created when the call says how, with the identifier it was matched by. A later
 * record can name one created earlier, as its parent for instance.
 */
export const writeRecords = async (
  db: DatabaseAdapter,
  writer: RecordWriter,
  access: Access,
  records: readonly BulkRecord[],
  dryRun = false
) => {
  const groups = await groupsByAttribute(db, writer.workspaceId);
  const results: BulkResult[] = [];
  for (const [index, record] of records.entries()) {
    const ref = record.ref === undefined ? {} : { ref: record.ref };
    try {
      results.push({
        index,
        ...ref,
        ...(await writeOrRehearse(db, writer, access, record, groups, dryRun))
      });
    } catch (error) {
      if (!(error instanceof ORPCError)) throw error;
      const data = error.data as { field_errors?: Record<string, string> } | undefined;
      results.push({
        index,
        ...ref,
        status: 'error',
        error: {
          code: ERROR_CODES[error.code] ?? 'invalid',
          message: error.message,
          ...(data?.field_errors === undefined ? {} : { field_errors: data.field_errors })
        }
      });
    }
  }
  const counts = Object.fromEntries(
    BULK_RESULT_STATUSES.map(status => [
      status,
      results.filter(result => result.status === status).length
    ])
  ) as Record<(typeof BULK_RESULT_STATUSES)[number], number>;
  return { results, counts };
};
