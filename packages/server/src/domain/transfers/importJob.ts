import {
  type ColumnMapping,
  IMPORT_JOB_TYPE,
  type ImportPayload,
  importPayloadSchema
} from '@hyllahq/api-types/transfersContract';
import type { DatabaseAdapter } from '../../db/database';
import { MODEL_READS, RECORD_READS, withCachedReads } from '../../db/cachedReads';
import { DatabaseError } from '../../db/databaseError';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import { refreshCompleteness } from '../completeness/completenessService';
import { insertRootEntity, newRootEntity } from '../entities/createEntity';
import { identifierChange } from '../externalIdentifiers/identifierHistory';
import { type ChangeSetHandle, openChangeSet, recordHistory } from '../history/historyService';
import type { JobRecordErrorInput } from '../jobs/db/jobsDatabase';
import type { JobDefinition } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import {
  OwnershipError,
  rebuildProjection,
  removeValue,
  setValue,
  ValueError,
  type WriteContext
} from '../values/valueService';
import { groupsByAttribute } from '../workspace/recordAccess';
import { CellError } from '@hyllahq/api-types/attributeTypes/definition';
import { isEmptyJsonValue, MappingError, mapCell, mapJsonValue, rowHash } from './importMapping';
import { cellFingerprint, type InputRecord, openRecords } from './importRecords';
import { createProblem, recordRights, runAccess, toStoredScope } from './transferSupport';

/** Rows per transaction. Small enough that a SQLite transaction stays short. */
export const IMPORT_CHUNK_ROWS = 50;

/** The position of the last record applied. */
type Checkpoint = { row: number };

type Column = {
  attribute: AttributeDb;
  mapping: ColumnMapping;
  locale: string;
  channel: string;
  field: string;
};

type RowResult = {
  errors: JobRecordErrorInput[];
  changed: boolean;
  unchanged: boolean;
};

const isValueError = (error: unknown) =>
  error instanceof ValueError || error instanceof AttributeValueError || error instanceof CellError;

/**
 * Sets the values of a CSV file, or of JSON records pushed by an upstream system, on the records
 * their identifier names, as the source of the import. Each row is one version of its record. A
 * row the source applied before, unchanged and under the same mapping, is skipped. A value that
 * fails is reported with its row and the rest still apply. An empty cell leaves the value as it
 * is, or with `clear_empty` removes the source's own value; a property a JSON record leaves out
 * always leaves it. The run acts with the rights of the user who started it.
 */
export const createImportJob = (db: DatabaseAdapter): JobDefinition<ImportPayload> => ({
  type: IMPORT_JOB_TYPE,
  payloadSchema: importPayloadSchema,
  handler: async context => {
    const { payload } = context;
    const { workspaceId, userId, access } = await runAccess(
      db,
      context.workspaceId,
      context.createdBy,
      payload
    );
    const file = await db.jobFiles.getFile(workspaceId, payload.file_id);
    if (file === null) throw new PermanentJobError('The file to import is gone');

    const readRecords = await openRecords(
      db,
      file.id,
      payload.format,
      payload.match.column,
      payload.columns.map(mapping => mapping.column)
    );
    const columnKind = payload.format === 'csv' ? 'column' : 'field';
    const columns: Column[] = [];
    for (const mapping of payload.columns) {
      const attribute = await db.attributes.getAttribute(workspaceId, mapping.attribute_id);
      if (attribute === null) {
        throw new PermanentJobError(`The attribute of column '${mapping.column}' is gone`);
      }
      const locale = mapping.locale ?? '*';
      const channel = mapping.channel ?? '*';
      columns.push({
        attribute,
        mapping,
        locale: toStoredScope(locale),
        channel: toStoredScope(channel),
        field: `${attribute.code}:${locale}:${channel}`
      });
    }
    const groups = await groupsByAttribute(db, workspaceId);
    const create = payload.create;
    const notCreatable = create === null ? null : createProblem(access, create.catalog_codes);
    // Emptying cells changes what a row asks for, so it is part of what a row is compared by
    const runHash = `${payload.mapping_hash}:${payload.clear_empty ? 'clear' : 'keep'}`;

    let checkpoint = (context.checkpoint as Checkpoint | null) ?? null;
    if (checkpoint === null) {
      let total = 0;
      for await (const _ of readRecords()) total++;
      checkpoint = { row: 0 };
      const start = checkpoint;
      await context.commitChunk(async () => ({
        done: 0,
        total,
        checkpoint: start
      }));
    }

    /** Applies one row: its errors, and whether it changed anything or was skipped unchanged. */
    const importRow = async (tx: DatabaseAdapter, input: InputRecord): Promise<RowResult> => {
      const { ref: recordRef, key } = input;
      const rowError = (code: string, message: string): JobRecordErrorInput => ({
        record_ref: recordRef,
        record_key: key === '' ? null : key,
        entity_id: null,
        field: null,
        code,
        message
      });
      const failed = (code: string, message: string): RowResult => ({
        errors: [rowError(code, message)],
        changed: false,
        unchanged: false
      });
      if (key === '') return failed('missing_identifier', 'The row has no identifier');

      const hash = rowHash(runHash, key, input.cells.map(cellFingerprint));
      let entityId = await tx.externalIdentifiers.findEntityId(
        workspaceId,
        payload.match.system,
        key
      );
      if (entityId !== null && !payload.reapply) {
        const last = await tx.importSources.getFingerprint(workspaceId, payload.source, key);
        if (last?.entity_id === entityId && last.hash === hash) {
          return { errors: [], changed: false, unchanged: true };
        }
      }

      // The row is one version, opened by the first change it makes
      let changeSet: ChangeSetHandle | undefined;
      const lazyChangeSet = async (on: DatabaseAdapter) => {
        changeSet ??= await openChangeSet(on, {
          workspaceId,
          actor: userId,
          token: payload.token_id,
          job: context.runId,
          source: payload.source,
          message: `Import of ${file.name}`
        });
        return changeSet;
      };
      /** Runs work that rolls back alone, with the change set it opened, if it fails. */
      const inSavepoint = async <T>(work: (savepoint: DatabaseAdapter) => Promise<T>, on = tx) => {
        const before = changeSet;
        try {
          return await on.core.savepoint(work);
        } catch (error) {
          changeSet = before;
          throw error;
        }
      };

      let changed = false;
      if (entityId === null) {
        if (create === null) {
          return failed(
            'unknown_record',
            `No record has ${payload.match.system} identifier '${key}'`
          );
        }
        if (notCreatable !== null) return failed('create_failed', notCreatable);
        const entity = newRootEntity(workspaceId, create.entity_type_id, create.family_id, 'draft');
        try {
          await inSavepoint(async savepoint => {
            const set = await lazyChangeSet(savepoint);
            await insertRootEntity(
              savepoint,
              { workspaceId, actor: userId, changeSet: set },
              entity,
              create.catalog_codes
            );
            await savepoint.externalIdentifiers.add({
              workspace_id: workspaceId,
              system: payload.match.system,
              id: key,
              entity_id: entity.id,
              created_at: entity.created_at
            });
            await recordHistory(savepoint, set, [
              identifierChange(entity.id, payload.match.system, key, false)
            ]);
            await refreshCompleteness(savepoint, workspaceId, entity.id);
          });
        } catch (error) {
          if (!(error instanceof DatabaseError)) throw error;
          return failed('create_failed', `The record could not be created: ${error.message}`);
        }
        entityId = entity.id;
        changed = true;
      }

      const target = entityId;
      // From here the row only writes values, so the record is read once
      const record = withCachedReads(tx, RECORD_READS);
      const rights = await recordRights(tx, access, workspaceId, target, 'data.edit');
      const errors: JobRecordErrorInput[] = [];
      // Rebuilt once after the row's values, not after each of them
      const staleRecords = new Set<string>();
      for (const [index, column] of columns.entries()) {
        const cell = input.cells[index] ?? { kind: 'absent' };
        if (cell.kind === 'absent') continue;
        const write: WriteContext = {
          workspaceId,
          actor: userId,
          token: payload.token_id,
          job: context.runId,
          // Where the value was read, so it can be found again in the file
          rawRef: `${file.name}, ${recordRef}, ${columnKind} '${column.mapping.column.trim()}'`,
          lazyChangeSet,
          staleRecords
        };
        const valueError = (code: string, message: string) =>
          errors.push({
            ...rowError(code, message),
            entity_id: target,
            field: column.field
          });
        const address = {
          entityId: target,
          attributeId: column.attribute.id,
          locale: column.locale,
          channel: column.channel,
          source: payload.source
        };
        const empty = cell.kind === 'csv' ? cell.text.trim() === '' : isEmptyJsonValue(cell.value);
        if (empty && !payload.clear_empty) continue;
        if (
          empty &&
          (await tx.values.getCandidate({
            workspace_id: workspaceId,
            entity_id: target,
            attribute_id: address.attributeId,
            locale: address.locale,
            channel: address.channel,
            source: address.source
          })) === null
        ) {
          continue;
        }
        if (!rights.value(column.locale, groups.get(column.attribute.id) ?? [])) {
          valueError('forbidden', 'You do not have access to change this value');
          continue;
        }
        try {
          // A value that fails takes back only its own changes
          await inSavepoint(async savepoint => {
            const wrote = empty
              ? await removeValue(savepoint, write, address)
              : await setValue(
                  savepoint,
                  write,
                  address,
                  cell.kind === 'csv'
                    ? await mapCell(
                        savepoint,
                        workspaceId,
                        column.attribute,
                        column.mapping,
                        cell.text
                      )
                    : await mapJsonValue(
                        savepoint,
                        workspaceId,
                        column.attribute,
                        column.mapping,
                        cell.value
                      ),
                  { skipUnchanged: true }
                );
            if (wrote) changed = true;
          }, record);
        } catch (error) {
          if (error instanceof MappingError) valueError(error.code, error.message);
          else if (error instanceof OwnershipError) valueError('source_not_allowed', error.message);
          else if (isValueError(error)) valueError('invalid_value', (error as Error).message);
          else throw error;
        }
      }

      for (const id of staleRecords) await rebuildProjection(record, workspaceId, id);

      // A row with errors is applied again next time, so what failed is tried again
      if (errors.length === 0) {
        await tx.importSources.putFingerprint({
          workspace_id: workspaceId,
          source: payload.source,
          record_key: key,
          entity_id: target,
          hash,
          run_id: context.runId,
          updated_at: new Date()
        });
      }
      return { errors, changed, unchanged: false };
    };

    let rows: InputRecord[] = [];
    const commit = async () => {
      if (rows.length === 0) return;
      const chunk = rows;
      rows = [];
      await context.commitChunk(async tx => {
        const reading = withCachedReads(tx, MODEL_READS);
        const errors: JobRecordErrorInput[] = [];
        let changed = 0;
        let failed = 0;
        let unchanged = 0;
        for (const input of chunk) {
          if (input.blank) continue;
          const result = await importRow(reading, input);
          errors.push(...result.errors);
          if (result.changed) changed++;
          if (result.unchanged) unchanged++;
          if (result.errors.length > 0) failed++;
        }
        return {
          done: chunk.length,
          changed,
          failed,
          unchanged,
          errors,
          checkpoint: {
            row: (chunk.at(-1) as InputRecord).position
          } satisfies Checkpoint
        };
      });
    };

    for await (const row of readRecords()) {
      if (row.position <= checkpoint.row) continue;
      rows.push(row);
      if (rows.length >= IMPORT_CHUNK_ROWS) await commit();
    }
    await commit();
    return null;
  }
});
