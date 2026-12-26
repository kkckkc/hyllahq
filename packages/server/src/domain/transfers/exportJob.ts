import { scopeOfAddress } from '../values/valueScope';
import {
  EXPORT_JOB_TYPE,
  type ExportPayload,
  exportPayloadSchema
} from '@hyllahq/api-types/transfersContract';
import type { Access } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import type { EntityFilter } from '../entities/db/entitiesDatabase';
import { matchingRecords } from '../entities/matchingRecords';
import { asksUnreadableLocale } from '../entities/searchReach';
import { filterProblems } from '../filters/filterProblems';
import type { JobDefinition } from '../jobs/jobDefinition';
import { PermanentJobError } from '../jobs/jobRetry';
import { readValues } from '../values/valueService';
import { groupsByAttribute } from '../workspace/recordAccess';
import { formatCsvRecord, UTF8_BOM } from './csv';
import { valueToCell } from './csvValues';
import { recordRights, runAccess, storeFile, toStoredScope } from './transferSupport';

/** Records per transaction. */
export const EXPORT_CHUNK_RECORDS = 100;

/** Records looked up at a time, as a filter is searched for in full each time. */
const EXPORT_PAGE_RECORDS = 1000;

export const BROKEN_FILTER =
  'The filter refers to something that is gone, or asks what cannot be asked, so nothing is exported';

type Checkpoint = { fileId: string; afterId: string | null; seq: number };

type Column = { header: string; attribute: AttributeDb; locale: string };

const encoder = new TextEncoder();

/** The columns: one per attribute, and per locale for a localizable one. */
export const exportColumns = (attributes: AttributeDb[], locales: readonly string[]): Column[] =>
  attributes.flatMap(attribute =>
    attribute.localizable
      ? locales
          .filter(locale => locale !== '*')
          .map(locale => ({
            header: `${attribute.code}@${locale}`,
            attribute,
            locale
          }))
      : [{ header: attribute.code, attribute, locale: '' }]
  );

/** The records of an export, held to what the user may read as it runs. */
const exportedRecords = async (
  db: DatabaseAdapter,
  access: Access,
  workspaceId: string,
  { catalog, selection }: ExportPayload
): Promise<EntityFilter> => {
  if (selection === undefined) return catalog === undefined ? {} : { catalog };
  if (asksUnreadableLocale(access, selection)) {
    throw new PermanentJobError('The filter asks about a locale that cannot be read');
  }
  // Something may have been deleted since the export was started
  if ((await filterProblems(db, workspaceId, selection.record_filter)).length > 0) {
    throw new PermanentJobError(BROKEN_FILTER);
  }
  return matchingRecords(db, access, workspaceId, selection);
};

/**
 * Writes the values of the records to a CSV file, one row per record, appending a part of the
 * file with each chunk. Values out of the reach of the user who started it are left empty, and
 * records out of reach are left out.
 */
export const createExportJob = (db: DatabaseAdapter): JobDefinition<ExportPayload> => ({
  type: EXPORT_JOB_TYPE,
  payloadSchema: exportPayloadSchema,
  handler: async context => {
    const { payload } = context;
    const { workspaceId, userId, access } = await runAccess(
      db,
      context.workspaceId,
      context.createdBy,
      payload
    );
    const attributes: AttributeDb[] = [];
    for (const id of payload.attribute_ids) {
      const attribute = await db.attributes.getAttribute(workspaceId, id);
      if (attribute === null) throw new PermanentJobError(`Attribute ${id} is gone`);
      attributes.push(attribute);
    }
    const columns = exportColumns(attributes, payload.locales);
    const catalog = toStoredScope(payload.content_catalog);
    const channel = toStoredScope(payload.channel);
    const system = payload.identifier_system;
    const filter = await exportedRecords(db, access, workspaceId, payload);
    const idsAfter = (after: string | null) =>
      db.entities.listEntityIdsAfter(workspaceId, filter, after, EXPORT_PAGE_RECORDS);
    const groups = await groupsByAttribute(db, workspaceId);
    const locales = [...new Set(columns.map(column => column.locale))];

    let checkpoint = (context.checkpoint as Checkpoint | null) ?? null;
    if (checkpoint === null) {
      let total = 0;
      for (let after: string | null = null; ; ) {
        const ids = await idsAfter(after);
        total += ids.length;
        if (ids.length < EXPORT_PAGE_RECORDS) break;
        after = ids.at(-1) as string;
      }
      const header = ['id', ...(system === undefined ? [] : [system]), 'status'];
      const text = UTF8_BOM + formatCsvRecord([...header, ...columns.map(column => column.header)]);
      await context.commitChunk(async tx => {
        const file = await storeFile(
          tx,
          {
            workspaceId,
            runId: context.runId,
            kind: 'export',
            name: `export-${new Date().toISOString().slice(0, 10)}.csv`
          },
          'text/csv',
          encoder.encode(text),
          userId
        );
        return {
          done: 0,
          total,
          checkpoint: { fileId: file.id, afterId: null, seq: 1 }
        };
      });
      checkpoint = context.checkpoint as Checkpoint;
    }

    let page: string[] = [];
    for (;;) {
      const { fileId, afterId, seq } = checkpoint;
      if (page.length === 0) page = await idsAfter(afterId);
      if (page.length === 0) return { file_id: fileId };
      const ids = page.slice(0, EXPORT_CHUNK_RECORDS);
      page = page.slice(EXPORT_CHUNK_RECORDS);
      await context.commitChunk(async tx => {
        let text = '';
        let written = 0;
        for (const id of ids) {
          const rights = await recordRights(tx, access, workspaceId, id, 'data.view');
          const entity = await tx.entities.getEntity(workspaceId, id);
          if (!rights.record || entity === null) continue;
          const values = new Map<string, unknown>();
          for (const locale of locales) {
            for (const value of await readValues(
              tx,
              workspaceId,
              id,
              { locale, catalog, channel },
              {
                readable: (attributeId, at) =>
                  rights.value(scopeOfAddress({ locale: at }), groups.get(attributeId) ?? [])
              }
            )) {
              values.set(`${value.attribute_id}@${locale}`, value.value);
            }
          }
          const identifier =
            system === undefined
              ? []
              : [
                  (await tx.externalIdentifiers.listForEntity(workspaceId, id)).find(
                    entry => entry.system === system
                  )?.id ?? ''
                ];
          const cells = columns.map(({ attribute, locale }) =>
            valueToCell(attribute, values.get(`${attribute.id}@${locale}`))
          );
          text += formatCsvRecord([id, ...identifier, entity.status, ...cells]);
          written++;
        }
        if (text !== '') await tx.jobFiles.appendPart(fileId, seq + 1, encoder.encode(text));
        return {
          done: ids.length,
          changed: written,
          checkpoint: {
            fileId,
            afterId: ids.at(-1) ?? afterId,
            seq: text === '' ? seq : seq + 1
          } satisfies Checkpoint
        };
      });
      checkpoint = context.checkpoint as Checkpoint;
    }
  }
});
