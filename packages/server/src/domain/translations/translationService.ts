import { sameScope, scopeKey, sourceScope, type ValueScope } from '../values/valueScope';
import { createAssistant } from '../translationMemory/assistance';
import type { TranslationAssistance } from '@hyllahq/api-types/translationsContract';
import type { Access, GrantScope } from '@hyllahq/api-types/permissions';
import type {
  TranslationItem,
  TranslationLanguage,
  TranslationQueueStatus
} from '@hyllahq/api-types/translationsContract';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { ModelLabeller } from '../locales/modelLabels';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import { type Actor, createRequest } from '../changeRequests/changeRequestService';
import type { LocaleDb } from '../locales/db/localesDatabase';
import { readTitles } from '../variants/variantTree';
import { groupsByAttribute, valueReachesOf } from '../workspace/recordAccess';
import { toApi, toStored } from '../values/valuesOrpc';
import { entityChain, readValues, setValue, type WriteContext } from '../values/valueService';
import type {
  TranslationScope,
  TranslationStage,
  TranslationWorkRow,
  TranslationWorkStatus
} from './db/translationsDatabase';

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

export const TRANSLATABLE = new Set(['text', 'rich_text']);

/** A locale that can be translated into: switched on, with a fallback to translate from. */
export const isTranslatable = (locale: LocaleDb): locale is LocaleDb & { fallback_code: string } =>
  locale.enabled && locale.fallback_code !== null;

/**
 * Where the user may edit values at a locale: the catalogs and attribute groups of the grants that
 * reach it, or 'all'. Each part may come from a different grant, so this can reach further than any
 * one grant; a save is still checked against the grants themselves.
 */
export const editReachAt = (
  access: Access,
  locale: string
): { held: boolean; catalogs: 'all' | string[]; groups: 'all' | string[] } => {
  if (access.isAdmin) return { held: true, catalogs: 'all', groups: 'all' };
  const grants = access.grants.filter(
    grant =>
      grant.capabilities.includes('data.edit') &&
      (grant.scope?.locales === undefined || grant.scope.locales.includes(locale))
  );
  const union = (pick: (scope: GrantScope) => readonly string[] | undefined) =>
    grants.some(grant => pick(grant.scope ?? {}) === undefined)
      ? ('all' as const)
      : [...new Set(grants.flatMap(grant => pick(grant.scope ?? {}) ?? []))];
  return {
    held: grants.length > 0,
    catalogs: union(scope => scope.catalogs),
    groups: union(scope => scope.attributeGroups)
  };
};

/** What the user may translate into a locale, as a scope for the translations database. */
export const scopeFor = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  locale: LocaleDb & { fallback_code: string },
  entityTypeId?: string
): Promise<TranslationScope | null> => {
  const reach = editReachAt(access, locale.code);
  if (!reach.held) return null;
  let attributeIds: string[] | undefined;
  if (reach.groups !== 'all') {
    const groups = reach.groups;
    const byAttribute = await groupsByAttribute(db, workspace);
    attributeIds = [...byAttribute]
      .filter(([, held]) => held.some(group => groups.includes(group)))
      .map(([id]) => id);
  }
  return {
    locale: locale.code,
    sourceLocale: locale.fallback_code,
    ...(entityTypeId === undefined ? {} : { entityTypeId }),
    ...(reach.catalogs === 'all' ? {} : { inCatalogs: reach.catalogs }),
    ...(attributeIds === undefined ? {} : { attributeIds })
  };
};

export const requireTranslatable = async (db: DatabaseAdapter, workspace: string, code: string) => {
  const locale = await db.locales.getLocale(workspace, code);
  if (locale === null) throw new ORPCError('NOT_FOUND', { message: 'Locale not found' });
  if (!isTranslatable(locale)) {
    throw badRequest(
      locale.enabled
        ? `Locale '${code}' has no fallback locale to translate from`
        : `Locale '${code}' is switched off`
    );
  }
  return locale;
};

/** The languages the user can translate into, with how much is left to do in each. */
export const listLanguages = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string
): Promise<TranslationLanguage[]> => {
  const languages: TranslationLanguage[] = [];
  for (const locale of await db.locales.listLocales(workspace)) {
    if (!isTranslatable(locale)) continue;
    const scope = await scopeFor(db, access, workspace, locale);
    if (scope === null) continue;
    languages.push({
      locale: locale.code,
      label: locale.label,
      source_locale: locale.fallback_code,
      review_translations: locale.review_translations,
      ...(await db.translations.counts(workspace, scope))
    });
  }
  return languages;
};

type Cursor = Pick<TranslationWorkRow, 'entity_id' | 'attribute_id' | 'catalog' | 'channel'>;

const encodeCursor = (row: Cursor) =>
  Buffer.from(JSON.stringify([row.entity_id, row.attribute_id, row.catalog, row.channel])).toString(
    'base64url'
  );

const decodeCursor = (cursor: string): Cursor => {
  try {
    const [entity_id, attribute_id, catalog, channel] = JSON.parse(
      Buffer.from(cursor, 'base64url').toString()
    ) as unknown[];
    if ([entity_id, attribute_id, catalog, channel].every(part => typeof part === 'string')) {
      return { entity_id, attribute_id, catalog, channel } as Cursor;
    }
  } catch {
    // Reported below
  }
  throw badRequest('Invalid cursor');
};

const QUEUE_STATUSES: Record<
  TranslationQueueStatus,
  { statuses: Exclude<TranslationWorkStatus, 'done'>[]; stage: TranslationStage }
> = {
  todo: { statuses: ['missing', 'outdated'], stage: 'open' },
  missing: { statuses: ['missing'], stage: 'open' },
  outdated: { statuses: ['outdated'], stage: 'open' },
  in_review: { statuses: ['missing', 'outdated'], stage: 'in_review' },
  at_service: { statuses: ['missing', 'outdated'], stage: 'at_service' }
};

/** One page of values to translate into a locale, with the source and translation of each. */
export const listQueue = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  input: {
    locale: string;
    status: TranslationQueueStatus;
    entity_type_id?: string | undefined;
    cursor?: string | undefined;
    limit: number;
  },
  nameOf: ModelLabeller
): Promise<{ items: TranslationItem[]; next_cursor: string | null }> => {
  const locale = await requireTranslatable(db, workspace, input.locale);
  const scope = await scopeFor(db, access, workspace, locale, input.entity_type_id);
  if (scope === null) {
    throw new ORPCError('FORBIDDEN', {
      message: 'You do not have access to change values at this locale'
    });
  }
  // One more than asked shows whether there is a next page
  const rows = await db.translations.listQueue(workspace, {
    ...scope,
    ...QUEUE_STATUSES[input.status],
    ...(input.cursor === undefined ? {} : { after: decodeCursor(input.cursor) }),
    limit: input.limit + 1
  });
  const page = rows.slice(0, input.limit);
  const items = await describe(db, access, workspace, locale, page, nameOf);
  return {
    items,
    next_cursor: rows.length > input.limit ? encodeCursor(page.at(-1)!) : null
  };
};

/** The rows of a page as the API returns them, reading what each record holds now. */
export const describe = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  locale: LocaleDb & { fallback_code: string },
  rows: TranslationWorkRow[],
  nameOf: ModelLabeller
): Promise<TranslationItem[]> => {
  const entityIds = [...new Set(rows.map(row => row.entity_id))];
  const reaches = await valueReachesOf(db, access, workspace, entityIds);
  const [titles, attributes] = await Promise.all([
    readTitles(db, workspace, entityIds, reaches),
    db.attributes.listAttributes(workspace, true)
  ]);
  const attributeById = new Map<string, AttributeDb>(
    attributes.map(attribute => [attribute.id, attribute])
  );

  // What each record shows at a locale and a catalog or channel, read once for every row that needs it
  const shown = new Map<string, Promise<Awaited<ReturnType<typeof readValues>>>>();
  const valuesAt = (entityId: string, scope: ValueScope) => {
    const key = `${entityId}|${scopeKey(scope)}`;
    if (!shown.has(key)) {
      shown.set(key, readValues(db, workspace, entityId, scope, { readable: reaches(entityId) }));
    }
    return shown.get(key)!;
  };

  const items: TranslationItem[] = [];
  for (const row of rows) {
    const attribute = attributeById.get(row.attribute_id);
    if (attribute === undefined || !TRANSLATABLE.has(attribute.type)) continue;
    const { catalog, channel } = row;
    const source = (
      await valuesAt(row.entity_id, { locale: locale.fallback_code, catalog, channel })
    ).find(value => value.attribute_id === row.attribute_id);
    const target = (await valuesAt(row.entity_id, { locale: locale.code, catalog, channel })).find(
      value => value.attribute_id === row.attribute_id && value.fallback === null
    );
    let previous: TranslationItem['previous_source'] = null;
    if (row.status === 'outdated') {
      const chain = await entityChain(db, workspace, row.entity_id);
      const own = (await db.values.listCandidates(workspace, [row.entity_id])).find(
        candidate =>
          candidate.attribute_id === row.attribute_id &&
          sameScope(candidate, { locale: locale.code, catalog, channel }) &&
          candidate.state === 'active' &&
          candidate.source_sequence !== null
      );
      if (own !== undefined) {
        previous = await db.translations.sourceAt(
          workspace,
          chain,
          row.attribute_id,
          await sourceScope(db, workspace, own.source_locale ?? locale.fallback_code, row),
          own.source_sequence!
        );
      }
    }
    const config = attribute.config as { max_length?: number };
    items.push({
      entity: {
        id: row.entity_id,
        entity_type_id: row.entity_type_id,
        title: titles.get(row.entity_id) ?? row.entity_id
      },
      attribute: {
        id: attribute.id,
        code: attribute.code,
        label: nameOf(attribute),
        type: attribute.type as 'text' | 'rich_text',
        max_length: config.max_length ?? null
      },
      catalog: toApi(row.catalog),
      channel: toApi(row.channel),
      status: row.status === 'outdated' ? 'outdated' : 'missing',
      source: { locale: locale.fallback_code, value: source?.value ?? null },
      previous_source: previous,
      translation: target?.value ?? null,
      change_request_id: row.change_request_id
    });
  }
  return items;
};

/**
 * Saves a translation into a locale, from its fallback. When the locale requires review it is
 * submitted to the approvers instead and the record stays as it is.
 */
export const saveTranslation = async (
  db: DatabaseAdapter,
  actor: Actor,
  write: WriteContext,
  input: {
    locale: string;
    entity_id: string;
    attribute_id: string;
    catalog: string;
    channel: string;
    value: unknown;
  }
): Promise<{ result: 'applied' | 'submitted'; change_request_id: string | null }> => {
  const workspace = actor.workspaceId;
  const locale = await requireTranslatable(db, workspace, input.locale);
  const attribute = await db.attributes.getAttribute(workspace, input.attribute_id);
  if (attribute === null) throw new ORPCError('NOT_FOUND', { message: 'Attribute not found' });
  if (!TRANSLATABLE.has(attribute.type) || !attribute.localizable) {
    throw badRequest(`Attribute '${attribute.code}' is not a localizable text`);
  }
  if (locale.review_translations) {
    const { request } = await createRequest(db, actor, {
      entity_id: input.entity_id,
      title: `Translation into ${locale.label}: ${attribute.label}`,
      items: [
        {
          attribute_id: input.attribute_id,
          locale: input.locale,
          catalog: input.catalog,
          channel: input.channel,
          value: input.value
        }
      ],
      submit: true
    });
    return { result: 'submitted', change_request_id: request.id };
  }
  await setValue(
    db,
    write,
    {
      entityId: input.entity_id,
      attributeId: input.attribute_id,
      locale: input.locale,
      catalog: toStored(input.catalog),
      channel: toStored(input.channel),
      source: 'ui'
    },
    input.value,
    { sourceLocale: locale.fallback_code }
  );
  return { result: 'applied', change_request_id: null };
};

/** The glossary terms of a value's source, and earlier translations of similar sources. */
export const translationAssistance = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  input: { entity_id: string; attribute_id: string } & ValueScope,
  nameOf: ModelLabeller
): Promise<TranslationAssistance> => {
  const locale = await requireTranslatable(db, workspace, input.locale);
  const catalog = toStored(input.catalog);
  const channel = toStored(input.channel);
  const reaches = await valueReachesOf(db, access, workspace, [input.entity_id]);
  const source = (
    await readValues(
      db,
      workspace,
      input.entity_id,
      { locale: locale.fallback_code, catalog, channel },
      { readable: reaches(input.entity_id) }
    )
  ).find(value => value.attribute_id === input.attribute_id)?.value;
  if (typeof source !== 'string') return { glossary: [], matches: [] };

  const assistant = await createAssistant(
    db,
    workspace,
    { locale: locale.code, sourceLocale: locale.fallback_code },
    access
  );
  const hits = await assistant.memory({
    entity_id: input.entity_id,
    attribute_id: input.attribute_id,
    catalog,
    channel,
    source
  });
  const ids = [...new Set(hits.map(hit => hit.entry.entity_id))];
  const entities = new Map(
    await Promise.all(
      ids.map(async id => [id, await db.entities.getEntity(workspace, id)] as const)
    )
  );
  const [titles, attributes] = await Promise.all([
    readTitles(db, workspace, ids, await valueReachesOf(db, access, workspace, ids)),
    db.attributes.listAttributes(workspace, true)
  ]);
  return {
    glossary: assistant.glossary(source),
    matches: hits.map(({ score, entry }) => {
      const entity = entities.get(entry.entity_id);
      const attribute = attributes.find(one => one.id === entry.attribute_id);
      return {
        score,
        source: entry.source_text,
        target: entry.target_text,
        origin: entry.origin,
        entity: entity
          ? {
              id: entity.id,
              entity_type_id: entity.entity_type_id,
              title: titles.get(entity.id) ?? entity.id
            }
          : null,
        attribute_label: attribute ? nameOf(attribute) : null
      };
    })
  };
};
