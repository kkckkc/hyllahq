import {
  IMPORT_JOB_TYPE,
  type ImportPayload,
  importPayloadSchema
} from '@hyllahq/api-types/transfersContract';
import type { DatabaseAdapter } from '../../db/database';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import { AttributeValueError } from '../attributes/attributeValues';
import { type ChangeSetHandle, openChangeSet } from '../history/historyService';
import type { JobRecordErrorInput } from '../jobs/db/jobsDatabase';
import type { JobDefinition } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import { setValue, ValueError } from '../values/valueService';
import { groupsByAttribute } from '../workspace/recordAccess';
import { isBlankRecord, readCsvRecords } from './csv';
import { CellError, cellToValue } from './csvValues';
import { readFileParts, recordRights, runAccess, toStoredScope } from './transferSupport';

/** Rows per transaction. Small enough that a SQLite transaction stays short. */
export const IMPORT_CHUNK_ROWS = 50;

type Checkpoint = { row: number };

type Column = {
  index: number;
  attribute: AttributeDb;
  locale: string;
  channel: string;
  field: string;
};

/** The rows of a file after its header, numbered as a spreadsheet shows them: the header is 1. */
async function* dataRows(db: DatabaseAdapter, fileId: string) {
  let line = 0;
  for await (const record of readCsvRecords(readFileParts(db, fileId))) {
    line++;
    if (line > 1) yield { line, record };
  }
}

const readHeader = async (db: DatabaseAdapter, fileId: string) => {
  for await (const record of readCsvRecords(readFileParts(db, fileId))) {
    return record.map(column => column.trim());
  }
  return [];
};

const isValueError = (error: unknown) =>
  error instanceof ValueError || error instanceof AttributeValueError || error instanceof CellError;

/**
 * Sets the values of a CSV file on the records its identifier column names. Each row is one
 * version of its record. A value that fails is reported with its row and the rest still apply;
 * empty cells leave values as they are. The run acts with the rights of the user who started it.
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
      payload.token_grant
    );
    const file = await db.jobFiles.getFile(workspaceId, payload.file_id);
    if (file === null) throw new PermanentJobError('The file to import is gone');

    const header = await readHeader(db, file.id);
    const indexOf = (column: string) => {
      const index = header.indexOf(column.trim());
      if (index < 0) throw new PermanentJobError(`The file has no column '${column}'`);
      return index;
    };
    const keyIndex = indexOf(payload.match.column);
    const columns: Column[] = [];
    for (const mapping of payload.columns) {
      const attribute = await db.attributes.getAttribute(workspaceId, mapping.attribute_id);
      if (attribute === null) {
        throw new PermanentJobError(`The attribute of column '${mapping.column}' is gone`);
      }
      columns.push({
        index: indexOf(mapping.column),
        attribute,
        locale: toStoredScope(mapping.locale),
        channel: toStoredScope(mapping.channel),
        field: `${attribute.code}:${mapping.locale}:${mapping.channel}`
      });
    }
    const groups = await groupsByAttribute(db, workspaceId);

    let checkpoint = (context.checkpoint as Checkpoint | null) ?? null;
    if (checkpoint === null) {
      let total = 0;
      for await (const _ of dataRows(db, file.id)) total++;
      checkpoint = { row: 1 };
      const start = checkpoint;
      await context.commitChunk(async () => ({ done: 0, total, checkpoint: start }));
    }

    /** Applies one row; its errors, and whether any value changed. */
    const importRow = async (
      tx: DatabaseAdapter,
      line: number,
      record: string[]
    ): Promise<{ errors: JobRecordErrorInput[]; changed: boolean }> => {
      const recordRef = `row ${line}`;
      const key = record[keyIndex]?.trim() ?? '';
      const rowError = (code: string, message: string): JobRecordErrorInput => ({
        record_ref: recordRef,
        record_key: key === '' ? null : key,
        entity_id: null,
        field: null,
        code,
        message
      });
      if (key === '') {
        return {
          errors: [rowError('missing_identifier', 'The row has no identifier')],
          changed: false
        };
      }
      const entityId = await tx.externalIdentifiers.findEntityId(
        workspaceId,
        payload.match.system,
        key
      );
      if (entityId === null) {
        return {
          errors: [
            rowError('unknown_record', `No record has ${payload.match.system} identifier '${key}'`)
          ],
          changed: false
        };
      }

      const rights = await recordRights(tx, access, workspaceId, entityId, 'data.edit');
      const errors: JobRecordErrorInput[] = [];
      let changeSet: ChangeSetHandle | undefined;
      let changed = false;
      for (const column of columns) {
        const cell = record[column.index] ?? '';
        if (cell.trim() === '') continue;
        const valueError = (code: string, message: string) =>
          errors.push({ ...rowError(code, message), entity_id: entityId, field: column.field });
        if (!rights.value(column.locale, groups.get(column.attribute.id) ?? [])) {
          valueError('forbidden', 'You do not have access to change this value');
          continue;
        }
        try {
          const value = cellToValue(column.attribute, cell);
          // A value that fails takes back only its own changes
          await tx.core.savepoint(async savepoint => {
            const set =
              changeSet ??
              (await openChangeSet(savepoint, {
                workspaceId,
                actor: userId,
                source: payload.source,
                message: `Import of ${file.name}`
              }));
            const wrote = await setValue(
              savepoint,
              { workspaceId, actor: userId, job: context.runId, rawRef: recordRef, changeSet: set },
              {
                entityId,
                attributeId: column.attribute.id,
                locale: column.locale,
                channel: column.channel,
                source: payload.source
              },
              value,
              { skipUnchanged: true }
            );
            changeSet = set;
            if (wrote) changed = true;
          });
        } catch (error) {
          if (!isValueError(error)) throw error;
          valueError('invalid_value', (error as Error).message);
        }
      }
      return { errors, changed };
    };

    let rows: { line: number; record: string[] }[] = [];
    const commit = async () => {
      if (rows.length === 0) return;
      const chunk = rows;
      rows = [];
      await context.commitChunk(async tx => {
        const errors: JobRecordErrorInput[] = [];
        let changed = 0;
        let failed = 0;
        for (const { line, record } of chunk) {
          if (isBlankRecord(record)) continue;
          const result = await importRow(tx, line, record);
          errors.push(...result.errors);
          if (result.changed) changed++;
          if (result.errors.length > 0) failed++;
        }
        return {
          done: chunk.length,
          changed,
          failed,
          errors,
          checkpoint: { row: (chunk.at(-1) as { line: number }).line } satisfies Checkpoint
        };
      });
    };

    for await (const row of dataRows(db, file.id)) {
      if (row.line <= checkpoint.row) continue;
      rows.push(row);
      if (rows.length >= IMPORT_CHUNK_ROWS) await commit();
    }
    await commit();
    return null;
  }
});
