import type { RollbackOperation } from '@hyllahq/api-types/releasesContract';
import {
  type DeliveryFormat,
  type DeliveryTemplateColumn,
  type FastPath,
  type FeedFormat,
  isFeedFormat
} from '@hyllahq/api-types/deliveriesContract';
import { type FieldNames, NO_FIELD_NAMES, sentNames, withSentNames } from '../channels/fieldNames';
import type { ExportedEntity } from '../variants/flattenExport';
import { formatCsvRecord, UTF8_BOM } from '../transfers/csv';
import { DeliveryError } from './deliveryErrors';
import { applyTemplate, columnValue } from './deliveryTemplate';
import { type EtimAttributes, toBmecatXml } from './bmecatFeed';
import { toGoogleXml } from './googleFeed';
import { toOpenAiJsonl } from './openaiFeed';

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
  // Only a channel that classifies by an imported taxonomy has categories
  const categories = entities.some(entity => entity.category !== undefined);
  const rows = entities.map(entity =>
    formatCsvRecord([
      entity.entity_id,
      String(entity.level),
      ...(categories
        ? [entity.category?.external_id ?? '', entity.category?.path.join(' > ') ?? '']
        : []),
      ...keys.map(key => cell(entity.values[key]))
    ])
  );
  const header = ['entity_id', 'level', ...(categories ? ['category_id', 'category_path'] : [])];
  return UTF8_BOM + formatCsvRecord([...header, ...keys]) + rows.join('');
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

/** The exported records without what only a feed reads. */
const plain = (entities: readonly ExportedEntity[]) =>
  entities.map(
    ({ group_id: _group, options: _options, images: _images, parent: _parent, ...entity }) => entity
  );

const contentOf = (
  entities: readonly ExportedEntity[],
  format: Exclude<DeliveryFormat, FeedFormat | 'gdsn_xml' | 'amazon_listings'>,
  template: readonly DeliveryTemplateColumn[] | null,
  names: FieldNames
) => {
  if (format === 'csv') {
    return template === null
      ? toCsv(withSentNames(entities, names))
      : toTemplateCsv(entities, template);
  }
  return JSON.stringify(
    template === null
      ? withSentNames(plain(entities), names)
      : entities.map(entity => applyTemplate(template, entity, format))
  );
};

/** What a feed needs besides its records. */
export type FeedContext = {
  locale: string;
  title: string;
  /** The ETIM features the attributes fill, for a BMEcat catalog. */
  etim?: EtimAttributes;
  /** The URL of the app, which public image links are below. */
  publicAppUrl?: string;
};

const safeName = (text: string) => text.replace(/[^A-Za-z0-9._-]/g, '_');

/** How each feed is written. */
const FEEDS: Record<
  FeedFormat,
  { extension: string; contentType: string; write: typeof toBmecatXml }
> = {
  google_xml: {
    extension: 'xml',
    contentType: 'application/xml; charset=utf-8',
    write: toGoogleXml
  },
  openai_jsonl: {
    extension: 'jsonl',
    contentType: 'application/x-ndjson; charset=utf-8',
    write: toOpenAiJsonl
  },
  bmecat_xml: {
    extension: 'xml',
    contentType: 'application/xml; charset=utf-8',
    write: toBmecatXml
  }
};

/**
 * A feed. Its name stays the same from delivery to delivery, as the receiver picks up an uploaded
 * file by it.
 */
const buildFeedFile = (
  entities: readonly ExportedEntity[],
  format: FeedFormat,
  channelCode: string,
  template: readonly DeliveryTemplateColumn[] | null,
  { locale, title, publicAppUrl, etim }: FeedContext
): DeliveryFile => {
  if (publicAppUrl === undefined && entities.some(entity => entity.images !== undefined)) {
    throw new DeliveryError(
      'The installation cannot link to images: PUBLIC_APP_URL is not set',
      true
    );
  }
  const { extension, contentType, write } = FEEDS[format];
  const name = [channelCode, locale].filter(Boolean).map(safeName).join('-');
  return {
    name: `${name}.${extension}`,
    contentType,
    bytes: Buffer.from(
      write(entities, template, { title, publicAppUrl: publicAppUrl ?? '', locale, etim }),
      'utf8'
    ),
    records: entities.length
  };
};

/**
 * The file of a delivery, as JSON, CSV or a feed. Without a template it holds what the channel exports, in
 * JSON the same as the export endpoint. The names are those of attributes the channel has not named.
 */
export const buildDeliveryFile = (
  entities: readonly ExportedEntity[],
  format: DeliveryFormat,
  channelCode: string,
  at: Date,
  template: readonly DeliveryTemplateColumn[] | null = null,
  feed: FeedContext = { locale: '', title: channelCode },
  names: FieldNames = NO_FIELD_NAMES
): DeliveryFile => {
  if (isFeedFormat(format)) {
    return buildFeedFile(entities, format, channelCode, template, feed);
  }
  // Its messages depend on what was sent before, so they are made by `prepareGdsnSend`
  if (format === 'gdsn_xml') throw new DeliveryError('A GDSN delivery has no single file', true);
  if (format === 'amazon_listings') {
    throw new DeliveryError('An Amazon delivery has no file', true);
  }
  // Colons are not allowed in file names on every system
  const stamp = at.toISOString().slice(0, 19).replaceAll(':', '').replace('T', '-');
  return {
    name: `${safeName(channelCode)}-${stamp}.${format}`,
    contentType: format === 'csv' ? 'text/csv; charset=utf-8' : 'application/json',
    bytes: Buffer.from(contentOf(entities, format, template, names), 'utf8'),
    records: entities.length
  };
};

export type Delisting = { entity_id: string; redirect_url: string | null };

/** The records to take off a target that does not receive everything it holds each time. */
export const buildDelistFile = (
  delistings: readonly Delisting[],
  format: Exclude<DeliveryFormat, FeedFormat | 'gdsn_xml' | 'amazon_listings'>,
  deliveryId: string
): DeliveryFile => {
  const csv = format === 'csv';
  const content = csv
    ? UTF8_BOM +
      formatCsvRecord(['operation', 'entity_id', 'redirect_url']) +
      delistings
        .map(({ entity_id, redirect_url }) =>
          formatCsvRecord(['unpublish', entity_id, redirect_url ?? ''])
        )
        .join('')
    : JSON.stringify({
        version: 1,
        delivery_id: deliveryId,
        operations: delistings.map(({ entity_id, redirect_url }) => ({
          operation: 'unpublish',
          entity_id,
          redirect_url
        }))
      });
  return {
    name: `delist-v1-${deliveryId}.${format}`,
    contentType: csv ? 'text/csv; charset=utf-8' : 'application/json',
    bytes: Buffer.from(content, 'utf8'),
    records: delistings.length
  };
};

/**
 * The changed values of records a target already holds. Every field of the fast path is there, and
 * null or empty when it has no value, so a receiver can apply a file again.
 */
export const buildUpdateFile = (
  entities: readonly ExportedEntity[],
  format: 'json' | 'csv',
  deliveryId: string,
  { fields, key_fields }: FastPath,
  template: readonly DeliveryTemplateColumn[] | null = null,
  names: FieldNames = NO_FIELD_NAMES
): DeliveryFile => {
  const sent = [...key_fields, ...fields];
  const named = sentNames(names, sent);
  const rows = entities.map(({ entity_id, values }) => ({
    entity_id,
    values: Object.fromEntries(
      sent.map(field => [field, Object.hasOwn(values, field) ? (values[field] ?? null) : null])
    )
  }));
  const columns: readonly DeliveryTemplateColumn[] =
    template?.filter(({ source }) => source.type === 'field' && sent.includes(source.field)) ??
    sent.map(field => ({ name: named.get(field)!, source: { type: 'field', field } }));
  const csv = format === 'csv';
  const content = csv
    ? UTF8_BOM +
      formatCsvRecord(['operation', 'entity_id', ...columns.map(column => column.name)]) +
      rows
        .map(row =>
          formatCsvRecord([
            'update',
            row.entity_id,
            ...columns.map(column => cell(columnValue(column.source, row)))
          ])
        )
        .join('')
    : JSON.stringify({
        version: 1,
        delivery_id: deliveryId,
        operations: (template === null ? withSentNames(rows, names) : rows).map(row => ({
          operation: 'update',
          entity_id: row.entity_id,
          values: template === null ? row.values : applyTemplate(columns, row, format)
        }))
      });
  return {
    name: `update-v1-${deliveryId}.${format}`,
    contentType: csv ? 'text/csv; charset=utf-8' : 'application/json',
    bytes: Buffer.from(content, 'utf8'),
    records: entities.length
  };
};

export const buildRollbackFile = (
  operations: readonly RollbackOperation[],
  format: DeliveryFormat,
  deliveryId: string,
  releaseId: string,
  template: readonly DeliveryTemplateColumn[] | null = null,
  names: FieldNames = NO_FIELD_NAMES
): DeliveryFile => {
  if (isFeedFormat(format)) {
    throw new DeliveryError('A feed is rolled back with a complete file', true);
  }
  if (format === 'gdsn_xml') {
    throw new DeliveryError('A GDSN delivery cannot be rolled back', true);
  }
  if (format === 'amazon_listings') {
    throw new DeliveryError('An Amazon delivery cannot be rolled back', true);
  }
  const csv = format === 'csv';
  // The operation names the record, so a template shapes only the values: fields and fixed texts
  const columns = template?.filter(
    ({ source }) => source.type === 'field' || source.type === 'text'
  );
  const shaped =
    columns === undefined
      ? withSentNames(operations, names)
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
