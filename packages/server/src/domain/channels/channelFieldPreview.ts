import {
  type ChannelFieldSample,
  FIELD_PREVIEW_RECORDS
} from '@hyllahq/api-types/channelsContract';
import { type Access, localesAnywhere, scopeOf } from '@hyllahq/api-types/permissions';
import { limitText, sizeOf } from '@hyllahq/api-types/templateLimit';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { withLinkValues } from '../deliveries/linkValues';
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
  exportEntityValues,
  loadExportShaping
} from '../variants/flattenExport';
import { isViewable, rootOf, valueReachOf, viewableLocales } from '../workspace/recordAccess';
import { requireMappings, requireTemplates } from './channelFieldRules';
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

/** What a field that is not saved yet would hold, for a few records that the channel sends. */
export const previewChannelField = async (
  db: DatabaseAdapter,
  saved: ChannelDb,
  draft: FieldDraft,
  access: Access,
  publicAppUrl: string | undefined
): Promise<ChannelFieldSample[]> => {
  const workspace = saved.workspace_id;
  const { locale, template } = draft;
  if (!isViewable(localesAnywhere(access, 'data.view'), locale)) {
    throw new ORPCError('FORBIDDEN', { message: 'You do not have access to this locale' });
  }
  const channel = withDraft(saved, draft);
  await requireMappings(
    db,
    workspace,
    channel.attribute_mappings.filter(one => one.target_field === FIELD)
  );
  await requireTemplates(db, workspace, channel.templates);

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
    const values = await exportEntityValues(db, shaping, id, await readable(id));
    const [row] = await withLinks(
      db,
      shaping,
      [
        {
          entity_id: id,
          level: first.depth,
          values: Object.hasOwn(values, FIELD) ? { [FIELD]: values[FIELD] } : {}
        }
      ],
      access
    );
    const value = withLinkValues(row!, 'csv', publicAppUrl).values[FIELD] ?? null;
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
