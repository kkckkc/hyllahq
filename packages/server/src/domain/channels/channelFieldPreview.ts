import {
  type ChannelFieldSample,
  FIELD_PREVIEW_RECORDS
} from '@hyllahq/api-types/channelsContract';
import { type Access, localesAnywhere, scopeOf } from '@hyllahq/api-types/permissions';
import { limitText, sizeOf, type TemplateLimit } from '@hyllahq/api-types/templateLimit';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { columnValue } from '../deliveries/deliveryTemplate';
import { templateFields } from '../deliveries/columnTemplate';
import { withLinkUrls, withLinkValues } from '../deliveries/linkValues';
import { reachedSearch } from '../entities/searchReach';
import type {
  ChannelAttributeMapping,
  ChannelDb,
  ChannelTemplate
} from '../locales/db/localesDatabase';
import { nameRecords } from '../readiness/channelIssues';
import {
  channelEntities,
  entitiesAtLevel,
  type ExportedEntity,
  exportEntityContent,
  loadExportShaping
} from '../variants/flattenExport';
import { isViewable, rootOf, valueReachOf, viewableLocales } from '../workspace/recordAccess';
import {
  channelFieldsOf,
  checkFieldTemplate,
  requireMappings,
  requireTemplates
} from './channelFieldRules';
import { withLinks } from './exportLinks';

/** How many records are looked through for some that have a value. */
const LOOKED_AT = 20;

/** Names of fields are trimmed, so none of the channel's own is called this. */
const FIELD = ' preview';

type FieldDraft = {
  /** `''` for none */
  locale: string;
  replaces: string | null;
  mapping?: Omit<ChannelAttributeMapping, 'target_field' | 'passport_access'> | undefined;
  template?: Omit<ChannelTemplate, 'target_field'> | undefined;
};

/** The channel with the draft as one of its fields, in place of the one it replaces. */
const withDraft = (channel: ChannelDb, { replaces, mapping, template }: FieldDraft): ChannelDb => ({
  ...channel,
  attribute_mappings: [
    ...channel.attribute_mappings.filter(
      one => one.target_field !== replaces && one.attribute_id !== mapping?.attribute_id
    ),
    ...(mapping ? [{ ...mapping, target_field: FIELD, passport_access: 'public' as const }] : [])
  ],
  // The limit is applied afterwards, to tell how long the text was
  templates: template ? [{ ...template, target_field: FIELD, limit: undefined }] : []
});

type Limited = { limit?: TemplateLimit | undefined };

/** A few records that the channel sends, with what `sampleOf` makes of them. Those with a value first. */
const sampleRecords = async (
  db: DatabaseAdapter,
  channel: ChannelDb,
  {
    locale,
    template,
    options,
    sampleOf
  }: {
    /** `''` for none */
    locale: string;
    /** The template that the values are made by, whose limit they are not cut to yet */
    template?: Limited | undefined;
    /** The fields to tell the links and the texts of */
    options: { links: ReadonlySet<string>; texts: ReadonlySet<string> };
    sampleOf: (row: ExportedEntity) => unknown;
  },
  access: Access
): Promise<ChannelFieldSample[]> => {
  const workspace = channel.workspace_id;
  const reach = scopeOf(access, 'data.view');
  const ids = await db.entities.listEntityIdsAfter(
    workspace,
    {
      root_catalog: channel.catalog_code ?? undefined,
      channel_conditions: channel.criteria ? channel.code : undefined,
      in_catalogs: reach === 'all' ? undefined : reach
    },
    null,
    LOOKED_AT
  );
  const roots = new Set<string>();
  for (const entity of await db.entities.getEntities(workspace, ids)) {
    roots.add((await rootOf(db, entity)).id);
  }

  const shaping = await loadExportShaping(db, channel, locale);
  const readable = await valueReachOf(db, access, workspace);
  const filled: { id: string; value: unknown }[] = [];
  const empty: typeof filled = [];
  for (const root of roots) {
    if (filled.length === FIELD_PREVIEW_RECORDS) break;
    const entities = await channelEntities(db, channel, access, [root]);
    // One of each product, so that the samples differ
    const [first] = entitiesAtLevel(entities, channel.syndication_level ?? 0);
    if (first === undefined) continue;
    const { id } = first.entity;
    if (!isViewable(await viewableLocales(db, access, workspace, id), locale)) continue;
    const content = await exportEntityContent(db, shaping, id, options.texts, await readable(id));
    const [row] = await withLinks(
      db,
      shaping,
      [{ entity_id: id, level: first.depth, ...content }],
      access,
      options.links
    );
    const value = sampleOf(row!) ?? null;
    (value === null ? empty : filled).push({ id, value });
  }

  const samples = [...filled, ...empty].slice(0, FIELD_PREVIEW_RECORDS);
  const named = await nameRecords(
    db,
    workspace,
    samples.map(({ id }) => id),
    { reach: (await reachedSearch(db, access, workspace, {})).value_reach },
    { locales: shaping.locales, catalog: channel.catalog_code ?? '', channel: channel.code }
  );
  return samples.map(({ id, value }) => {
    const { title, identifier } = named(id);
    const text = template !== undefined && typeof value === 'string' ? value : null;
    return {
      entity_id: id,
      title: title ?? identifier,
      value: text === null ? value : limitText(text, template?.limit),
      size: text === null ? null : sizeOf(text, template?.limit?.unit ?? 'characters')
    };
  });
};

const requireLocale = (access: Access, locale: string) => {
  if (!isViewable(localesAnywhere(access, 'data.view'), locale)) {
    throw new ORPCError('FORBIDDEN', { message: 'You do not have access to this locale' });
  }
};

/** What a field that is not saved yet would hold, for a few records that the channel sends. */
export const previewChannelField = async (
  db: DatabaseAdapter,
  saved: ChannelDb,
  draft: FieldDraft,
  access: Access,
  publicAppUrl: string | undefined
): Promise<ChannelFieldSample[]> => {
  const { locale, template } = draft;
  requireLocale(access, locale);
  const channel = withDraft(saved, draft);
  await requireMappings(
    db,
    saved.workspace_id,
    channel.attribute_mappings.filter(one => one.target_field === FIELD)
  );
  await requireTemplates(db, saved.workspace_id, channel.templates);
  return sampleRecords(
    db,
    channel,
    {
      locale,
      template,
      options: { links: new Set([FIELD]), texts: new Set() },
      sampleOf: row => withLinkValues(row, 'csv', publicAppUrl).values[FIELD]
    },
    access
  );
};

/** What a column of a delivery target with the template would hold, for a few records. */
export const previewColumn = async (
  db: DatabaseAdapter,
  channel: ChannelDb,
  { locale, template, limit }: { locale: string; template: string } & Limited,
  access: Access,
  publicAppUrl: string | undefined
): Promise<ChannelFieldSample[]> => {
  requireLocale(access, locale);
  checkFieldTemplate('the column', template, await channelFieldsOf(db, channel));
  const source = { type: 'template' as const, template };
  const fields = templateFields([{ name: 'preview', source }]);
  return sampleRecords(
    db,
    channel,
    {
      locale,
      template: { limit },
      options: { links: fields, texts: fields },
      sampleOf: row => columnValue(source, withLinkUrls(row, publicAppUrl), 'json')
    },
    access
  );
};
