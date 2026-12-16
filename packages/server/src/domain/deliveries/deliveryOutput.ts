import type { RollbackOperation } from '@hyllahq/api-types/releasesContract';
import type { DeliveryFormat, DeliveryTemplateColumn } from '@hyllahq/api-types/deliveriesContract';
import type { ExportedEntity } from '../variants/flattenExport';
import { formatCsvRecord, UTF8_BOM } from '../transfers/csv';
import { applyTemplate, columnValue } from './deliveryTemplate';

export type DeliveryFile = {
  name: string;
  contentType: string;
  bytes: Buffer;
  records: number;
};

const cell = (value: unknown) => {
  if (value === null || value === undefined) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
};

/**
 * The channel export as CSV: one row per record, with its id and level, and a column for each
 * attribute that any record has a value for.
 */
export const toCsv = (entities: readonly ExportedEntity[]) => {
  const keys = [...new Set(entities.flatMap(entity => Object.keys(entity.values)))].sort();
  const rows = entities.map(entity =>
    formatCsvRecord([
      entity.entity_id,
      String(entity.level),
      ...keys.map(key => cell(entity.values[key]))
    ])
  );
  return UTF8_BOM + formatCsvRecord(['entity_id', 'level', ...keys]) + rows.join('');
};

/** The CSV of a template: each of its columns, also when no record has a value for it. */
const toTemplateCsv = (
  entities: readonly ExportedEntity[],
  template: readonly DeliveryTemplateColumn[]
) =>
  UTF8_BOM +
  formatCsvRecord(template.map(column => column.name)) +
  entities
    .map(entity =>
      formatCsvRecord(template.map(column => cell(columnValue(column.source, entity))))
    )
    .join('');

const contentOf = (
  entities: readonly ExportedEntity[],
  format: DeliveryFormat,
  template: readonly DeliveryTemplateColumn[] | null
) => {
  if (format === 'csv') {
    return template === null ? toCsv(entities) : toTemplateCsv(entities, template);
  }
  return JSON.stringify(
    template === null ? entities : entities.map(entity => applyTemplate(template, entity, format))
  );
};

/**
 * The file of a delivery, as JSON or CSV. Without a template it holds what the channel exports, in
 * JSON the same as the export endpoint.
 */
export const buildDeliveryFile = (
  entities: readonly ExportedEntity[],
  format: DeliveryFormat,
  channelCode: string,
  at: Date,
  template: readonly DeliveryTemplateColumn[] | null = null
): DeliveryFile => {
  // Colons are not allowed in file names on every system
  const stamp = at.toISOString().slice(0, 19).replaceAll(':', '').replace('T', '-');
  const safeCode = channelCode.replace(/[^A-Za-z0-9._-]/g, '_');
  return {
    name: `${safeCode}-${stamp}.${format}`,
    contentType: format === 'csv' ? 'text/csv; charset=utf-8' : 'application/json',
    bytes: Buffer.from(contentOf(entities, format, template), 'utf8'),
    records: entities.length
  };
};

export const buildRollbackFile = (
  operations: readonly RollbackOperation[],
  format: DeliveryFormat,
  deliveryId: string,
  releaseId: string,
  template: readonly DeliveryTemplateColumn[] | null = null
): DeliveryFile => {
  const csv = format === 'csv';
  // The operation names the record, so a template shapes only the values: fields and fixed texts
  const columns = template?.filter(
    ({ source }) => source.type === 'field' || source.type === 'text'
  );
  const shaped =
    columns === undefined
      ? operations
      : operations.map(operation => ({
          ...operation,
          values:
            operation.values === null
              ? null
              : applyTemplate(columns, { values: operation.values }, format)
        }));
  const content = csv
    ? UTF8_BOM +
      formatCsvRecord(['operation', 'entity_id', 'level', 'values_json']) +
      shaped
        .map(({ operation, entity_id, level, values }) =>
          formatCsvRecord([
            operation,
            entity_id,
            level === null ? '' : String(level),
            values === null ? '' : JSON.stringify(values)
          ])
        )
        .join('')
    : JSON.stringify({
        version: 1,
        release_id: releaseId,
        delivery_id: deliveryId,
        operations: shaped.map(({ operation, entity_id, level, values }) => ({
          operation,
          entity_id,
          level,
          values
        }))
      });
  return {
    name: `rollback-v1-${deliveryId}.${format}`,
    contentType: csv ? 'text/csv; charset=utf-8' : 'application/json',
    bytes: Buffer.from(content, 'utf8'),
    records: operations.length
  };
};
