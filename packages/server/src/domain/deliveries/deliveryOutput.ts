import type { RollbackOperation } from '@hyllahq/api-types/releasesContract';
import {
  CHANGES_COLUMNS,
  type DeliveryFormat,
  type DeliveryTemplateColumn,
  type FastPath,
  type FeedFormat,
  isFeedFormat
} from '@hyllahq/api-types/deliveriesContract';
import { type FieldNames, NO_FIELD_NAMES, sentNames, withSentNames } from '../channels/fieldNames';
import type { ExportedEntity } from '../variants/flattenExport';
import { formatCsvRecord, UTF8_BOM } from '../transfers/csv';
import { fastTemplates } from './fastPathPlan';
import { type LinkForm, withLinkUrls, withLinkValues } from './linkValues';
import { assetColumnsOf, withAssetRefs } from './assetValues';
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

/** The row with its links and assets as a file holds them. */
const asSent = <T extends Pick<ExportedEntity, 'values' | 'links' | 'assets'>>(
  row: T,
  form: LinkForm,
  publicAppUrl: string | undefined,
  assetsFolder: string | null
): T => withAssetRefs(withLinkValues(row, form, publicAppUrl), publicAppUrl, assetsFolder);

/**
 * The channel export as CSV: one row per record, with its id and level, and a column for each
 * attribute that any record has a value for, and for each role of the assets it has.
 */
export const toCsv = (entities: readonly ExportedEntity[]) => {
  const keys = [...new Set(entities.flatMap(entity => Object.keys(entity.values)))].sort();
  // Only a channel that classifies by an imported taxonomy has categories
  const categories = entities.some(entity => entity.category !== undefined);
  const header = [
    'entity_id',
    'level',
    ...(categories ? ['category_id', 'category_path'] : []),
    ...keys
  ];
  const assets = assetColumnsOf(entities, header);
  const rows = entities.map(entity =>
    formatCsvRecord([
      entity.entity_id,
      String(entity.level),
      ...(categories
        ? [entity.category?.external_id ?? '', entity.category?.path.join(' > ') ?? '']
        : []),
      ...keys.map(key => cell(entity.values[key])),
      ...assets.map(({ cellFor }) => cell(cellFor(entity)))
    ])
  );
  return UTF8_BOM + formatCsvRecord([...header, ...assets.map(({ name }) => name)]) + rows.join('');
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
      formatCsvRecord(template.map(column => cell(columnValue(column.source, entity, 'csv'))))
    )
    .join('');

/** The exported records without what only a feed reads. */
const plain = (entities: readonly ExportedEntity[]) =>
  entities.map(
    ({
      group_id: _group,
      options: _options,
      images: _images,
      links: _links,
      texts: _texts,
      parent: _parent,
      ...entity
    }) => entity
  );

const contentOf = (
  rows: readonly ExportedEntity[],
  format: Exclude<DeliveryFormat, FeedFormat | 'gdsn_xml' | 'amazon_listings'>,
  template: readonly DeliveryTemplateColumn[] | null,
  names: FieldNames,
  { publicAppUrl, assetsFolder = null }: Pick<FeedContext, 'publicAppUrl' | 'assetsFolder'>
) => {
  const entities = rows.map(row =>
    asSent(row, format === 'csv' ? 'csv' : 'json', publicAppUrl, assetsFolder)
  );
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
  /** The URL of the app, which public image links are below. Without it links have no URL. */
  publicAppUrl?: string;
  /** The folder that the files of assets are uploaded to; without it they are sent as links. */
  assetsFolder?: string | null;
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
  const urls = entities.map(entity => withLinkUrls(entity, publicAppUrl));
  const name = [channelCode, locale].filter(Boolean).map(safeName).join('-');
  return {
    name: `${name}.${extension}`,
    contentType,
    bytes: Buffer.from(
      write(urls, template, { title, publicAppUrl: publicAppUrl ?? '', locale, etim }),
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
    bytes: Buffer.from(contentOf(entities, format, template, names, feed), 'utf8'),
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
 * null or empty when it has no value, so a receiver can apply a file again. Columns with a template
 * that reads one of the fields are there too, filled from the record as `wholeOf` tells it.
 */
export const buildUpdateFile = (
  entities: readonly ExportedEntity[],
  format: 'json' | 'csv',
  deliveryId: string,
  { fields, key_fields }: FastPath,
  template: readonly DeliveryTemplateColumn[] | null = null,
  names: FieldNames = NO_FIELD_NAMES,
  publicAppUrl?: string,
  /** All that the receiver has of the record once it has the update */
  wholeOf: (entity: ExportedEntity) => ExportedEntity = entity => entity
): DeliveryFile => {
  const sent = [...key_fields, ...fields];
  const fast = fastTemplates(template, { fields });
  const filled = (template ?? []).filter(({ name }) => fast.has(name));
  const named = sentNames(names, sent);
  const linked = entities.map(entity => withLinkValues(entity, format, publicAppUrl));
  // Names of fields are trimmed, so none is called this
  const keyOf = (column: string) => ` ${column}`;
  const filledIn = (entity: ExportedEntity) => {
    if (filled.length === 0) return [];
    const whole = withLinkValues(wholeOf(entity), format, publicAppUrl);
    return filled.map(({ name, source }) => [
      keyOf(name),
      columnValue(source, whole, format) ?? null
    ]);
  };
  const rows = linked.map(({ entity_id, values, links }, index) => ({
    entity_id,
    links,
    values: Object.fromEntries([
      ...sent.map(field => [field, Object.hasOwn(values, field) ? (values[field] ?? null) : null]),
      ...filledIn(entities[index]!)
    ]) as Record<string, unknown>
  }));
  const columns: readonly DeliveryTemplateColumn[] =
    template?.flatMap((column): DeliveryTemplateColumn[] => {
      const { name, source } = column;
      if (filled.includes(column)) {
        return [{ name, source: { type: 'field', field: keyOf(name) } }];
      }
      return source.type === 'field' && sent.includes(source.field) ? [column] : [];
    }) ?? sent.map(field => ({ name: named.get(field)!, source: { type: 'field', field } }));
  const csv = format === 'csv';
  const content = csv
    ? UTF8_BOM +
      formatCsvRecord(['operation', 'entity_id', ...columns.map(column => column.name)]) +
      rows
        .map(row =>
          formatCsvRecord([
            'update',
            row.entity_id,
            ...columns.map(column => cell(columnValue(column.source, row, 'csv')))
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

const changesCsv = (
  type: 'full' | 'changes',
  entities: readonly ExportedEntity[],
  removals: readonly Delisting[],
  template: readonly DeliveryTemplateColumn[] | null,
  names: FieldNames
) => {
  let header: string[];
  let cells: (entity: ExportedEntity) => unknown[];
  let rows = entities;
  if (template === null) {
    rows = withSentNames(entities, names);
    const keys = [...new Set(rows.flatMap(entity => Object.keys(entity.values)))].sort();
    const categories = rows.some(entity => entity.category !== undefined);
    const fixed = ['level', ...(categories ? ['category_id', 'category_path'] : [])];
    const taken = new Set<string>([...CHANGES_COLUMNS, ...fixed, ...keys]);
    // A field of the channel can have the name of one of the columns before it
    const free = (key: string) => {
      if (!(CHANGES_COLUMNS as readonly string[]).includes(key)) return key;
      let number = 2;
      while (taken.has(`${key}_${number}`)) number++;
      return `${key}_${number}`;
    };
    const named = [...fixed, ...keys.map(free)];
    const assets = assetColumnsOf(rows, [...CHANGES_COLUMNS, ...named]);
    header = [...named, ...assets.map(({ name }) => name)];
    cells = ({ level, category, values, assets: listed }) => [
      level,
      ...(categories ? [category?.external_id, category?.path.join(' > ')] : []),
      ...keys.map(key => values[key]),
      ...assets.map(({ cellFor }) => cellFor({ assets: listed }))
    ];
  } else {
    // The id of the record is there already
    const columns = template.filter(({ name }) => name !== 'entity_id');
    header = columns.map(column => column.name);
    cells = entity => columns.map(column => columnValue(column.source, entity, 'csv'));
  }
  const empty = header.map(() => '');
  return (
    UTF8_BOM +
    formatCsvRecord([...CHANGES_COLUMNS, ...header]) +
    rows
      .map(entity =>
        formatCsvRecord([type, 'upsert', entity.entity_id, '', ...cells(entity).map(cell)])
      )
      .join('') +
    removals
      .map(({ entity_id, redirect_url }) =>
        formatCsvRecord([type, 'unpublish', entity_id, redirect_url ?? '', ...empty])
      )
      .join('')
  );
};

/**
 * What a target that is sent only changes gets: all it is to have, or the records that are new or
 * changed, whole, and those to take off. A receiver can apply a file again.
 */
export const buildChangesFile = (
  upserts: readonly ExportedEntity[],
  removals: readonly Delisting[],
  {
    type,
    format,
    deliveryId,
    at,
    template = null,
    names = NO_FIELD_NAMES,
    publicAppUrl,
    assetsFolder = null
  }: {
    type: 'full' | 'changes';
    format: 'json' | 'csv';
    deliveryId: string;
    at: Date;
    template?: readonly DeliveryTemplateColumn[] | null;
    names?: FieldNames;
    publicAppUrl?: string | undefined;
    assetsFolder?: string | null;
  }
): DeliveryFile => {
  const entities = upserts.map(entity => asSent(entity, format, publicAppUrl, assetsFolder));
  const csv = format === 'csv';
  const records = (): unknown[] =>
    template === null
      ? withSentNames(plain(entities), names)
      : entities.map(entity => applyTemplate(template, entity, format));
  const content = csv
    ? changesCsv(type, entities, removals, template, names)
    : JSON.stringify({
        version: 1,
        delivery_id: deliveryId,
        type,
        created_at: at.toISOString(),
        operations: [
          ...records().map((record, index) => ({
            operation: 'upsert',
            entity_id: entities[index]!.entity_id,
            record
          })),
          ...removals.map(({ entity_id, redirect_url }) => ({
            operation: 'unpublish',
            entity_id,
            redirect_url
          }))
        ]
      });
  // Sorted by name, uploads are in the order they were made
  const stamp = at
    .toISOString()
    .replace(/[-:.Z]/g, '')
    .replace('T', '-');
  return {
    name: `${type}-v1-${stamp}-${deliveryId}.${format}`,
    contentType: csv ? 'text/csv; charset=utf-8' : 'application/json',
    bytes: Buffer.from(content, 'utf8'),
    records: entities.length
  };
};

export const buildRollbackFile = (
  operations: readonly (RollbackOperation & {
    extras?: Pick<ExportedEntity, 'links' | 'texts' | 'assets'>;
  })[],
  format: DeliveryFormat,
  deliveryId: string,
  releaseId: string,
  template: readonly DeliveryTemplateColumn[] | null = null,
  names: FieldNames = NO_FIELD_NAMES,
  publicAppUrl?: string,
  /** Whether the target is sent the assets of records besides their values */
  listsAssets = false,
  assetsFolder: string | null = null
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
  // The operation names the record, so a layout shapes only the values: fields, assets, texts and
  // templates
  const columns = template?.filter(({ source }) =>
    ['field', 'assets', 'text', 'template'].includes(source.type)
  );
  const rows = operations.map(({ values, extras, ...operation }) => ({
    ...operation,
    // JSON in CSV files too
    ...(values === null
      ? { values, links: undefined, texts: undefined, assets: undefined }
      : asSent(
          { values, links: extras?.links, texts: extras?.texts, assets: extras?.assets },
          'json',
          publicAppUrl,
          assetsFolder
        ))
  }));
  const shaped =
    columns === undefined
      ? withSentNames(rows, names)
      : rows.map(({ links, texts, assets, ...operation }) => ({
          ...operation,
          assets: undefined,
          values:
            operation.values === null
              ? null
              : applyTemplate(
                  columns,
                  { values: operation.values, links, texts, assets },
                  format,
                  'json'
                )
        }));
  const beside = listsAssets && columns === undefined;
  const content = csv
    ? UTF8_BOM +
      formatCsvRecord([
        'operation',
        'entity_id',
        'level',
        'values_json',
        ...(beside ? ['assets_json'] : [])
      ]) +
      shaped
        .map(({ operation, entity_id, level, values, assets }) =>
          formatCsvRecord([
            operation,
            entity_id,
            level === null ? '' : String(level),
            values === null ? '' : JSON.stringify(values),
            ...(beside ? [assets === undefined ? '' : JSON.stringify(assets)] : [])
          ])
        )
        .join('')
    : JSON.stringify({
        version: 1,
        release_id: releaseId,
        delivery_id: deliveryId,
        operations: shaped.map(({ operation, entity_id, level, values, assets }) => ({
          operation,
          entity_id,
          level,
          values,
          ...(beside && assets !== undefined ? { assets } : {})
        }))
      });
  return {
    name: `rollback-v1-${deliveryId}.${format}`,
    contentType: csv ? 'text/csv; charset=utf-8' : 'application/json',
    bytes: Buffer.from(content, 'utf8'),
    records: operations.length
  };
};
