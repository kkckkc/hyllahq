import type { DatabaseAdapter } from '../../db/database';
import { effectiveAttributeIds, effectiveRequirements } from '../entities/familyRules';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import type { CompletenessRow } from './db/completenessDatabase';

/** The entity followed by its ancestors, so values inherited from variant parents are found. */
const chainOf = async (db: DatabaseAdapter, workspaceId: string, entity: EntityDb) => {
  const chain = [entity.id];
  let parent = entity.parent_id;
  while (parent !== null && !chain.includes(parent)) {
    chain.push(parent);
    parent = (await db.entities.getEntity(workspaceId, parent))?.parent_id ?? null;
  }
  return chain;
};

const isEmpty = (value: unknown) =>
  value === null ||
  value === undefined ||
  value === '' ||
  (Array.isArray(value) && value.length === 0);

/** What every entity of a workspace is scored against, loaded once so a batch does not repeat it. */
export type CompletenessContext = Awaited<ReturnType<typeof loadCompletenessContext>>;

export const loadCompletenessContext = async (db: DatabaseAdapter, workspaceId: string) => {
  const [typeLinks, familyLinks, memberships, requirements, attributes, channels, locales] =
    await Promise.all([
      db.entities.listEntityTypeGroups(workspaceId),
      db.entities.listFamilyGroups(workspaceId),
      db.attributes.listMemberships(workspaceId),
      db.requirements.listRequirements(workspaceId),
      db.attributes.listAttributes(workspaceId, false),
      db.locales.listChannels(workspaceId),
      db.locales.listLocales(workspaceId)
    ]);
  return {
    typeLinks,
    familyLinks,
    memberships,
    requirements,
    attributes: new Map(attributes.map(attribute => [attribute.id, attribute])),
    channels,
    enabled: new Set(locales.filter(locale => locale.enabled).map(locale => locale.code))
  };
};

/** A required value that is missing, or filled, for one attribute at one channel and locale. */
export type RequiredCell = {
  attributeId: string;
  channel: string;
  /** The locale of the score row it counts toward. */
  rowLocale: string;
  /** Where the value is stored: '' when the attribute is not localizable. */
  valueLocale: string;
  /** Where the value is stored: '' when the attribute is not channel specific. */
  valueChannel: string;
};

/** The values an entity must have, by channel and locale, as its type and family require them. */
export const requiredCells = (context: CompletenessContext, entity: EntityDb): RequiredCell[] => {
  const own = (links: { owner_id: string; group_id: string }[], id: string) =>
    links.filter(link => link.owner_id === id).map(link => link.group_id);
  const inSet = new Set(
    effectiveAttributeIds(
      own(context.typeLinks, entity.entity_type_id),
      own(context.familyLinks, entity.family_id),
      context.memberships
    )
  );
  const requirements = effectiveRequirements(
    context.requirements.filter(
      r => r.owner_kind === 'entity_type' && r.owner_id === entity.entity_type_id
    ),
    context.requirements.filter(r => r.owner_kind === 'family' && r.owner_id === entity.family_id)
  ).filter(r => inSet.has(r.attribute_id));

  const channels = new Map(context.channels.map(channel => [channel.code, channel]));
  const cells: RequiredCell[] = [];
  for (const requirement of requirements) {
    const attribute = context.attributes.get(requirement.attribute_id);
    const channel = channels.get(requirement.channel);
    if (!attribute || !channel) continue;
    // Every locale of the channel is scored on everything required, so a value that is not
    // localizable counts toward each of them
    const locales = channel.locale_codes.filter(code => context.enabled.has(code)).toSorted();
    for (const rowLocale of locales.length > 0 ? locales : ['']) {
      cells.push({
        attributeId: attribute.id,
        channel: channel.code,
        rowLocale,
        valueLocale: attribute.localizable ? rowLocale : '',
        valueChannel: attribute.scopable ? channel.code : ''
      });
    }
  }
  return cells;
};

/**
 * Scores one entity. A value counts when the entity or a variant parent holds an active value at
 * the exact address, or one that is not channel specific. A locale fallback does not count, so a
 * missing translation shows as missing.
 */
export const scoreEntity = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entity: EntityDb,
  context: CompletenessContext
): Promise<CompletenessRow[]> => {
  const cells = requiredCells(context, entity);
  if (cells.length === 0) return [];

  const chain = await chainOf(db, workspaceId, entity);
  const filled = new Set(
    (await db.values.listCandidates(workspaceId, chain))
      .filter(candidate => candidate.state === 'active' && !isEmpty(candidate.value))
      .map(
        candidate => `${candidate.attribute_id}\u0000${candidate.locale}\u0000${candidate.channel}`
      )
  );
  const has = (cell: RequiredCell) =>
    filled.has(`${cell.attributeId}\u0000${cell.valueLocale}\u0000${cell.valueChannel}`) ||
    filled.has(`${cell.attributeId}\u0000${cell.valueLocale}\u0000`);

  const rows = new Map<string, CompletenessRow>();
  for (const cell of cells) {
    const key = `${cell.channel}\u0000${cell.rowLocale}`;
    const row = rows.get(key) ?? {
      channel: cell.channel,
      locale: cell.rowLocale,
      required: 0,
      filled: 0,
      missing: []
    };
    row.required += 1;
    if (has(cell)) row.filled += 1;
    else row.missing.push(cell.attributeId);
    rows.set(key, row);
  }
  return [...rows.values()].toSorted(
    (a, b) => a.channel.localeCompare(b.channel) || a.locale.localeCompare(b.locale)
  );
};

/** Rescores one entity and stores the result. */
export const refreshCompleteness = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  context?: CompletenessContext
) => {
  const entity = await db.entities.getEntity(workspaceId, entityId);
  if (!entity) return;
  const rows = await scoreEntity(
    db,
    workspaceId,
    entity,
    context ?? (await loadCompletenessContext(db, workspaceId))
  );
  await db.completeness.replaceForEntity(workspaceId, entityId, rows);
};

/** Rescores every entity, for when requirements, channels or locales change. */
export const refreshAllCompleteness = async (db: DatabaseAdapter, workspaceId: string) => {
  const context = await loadCompletenessContext(db, workspaceId);
  for (const entity of await db.entities.listEntities(workspaceId, {})) {
    await db.completeness.replaceForEntity(
      workspaceId,
      entity.id,
      await scoreEntity(db, workspaceId, entity, context)
    );
  }
};

/**
 * Scores the workspaces that have never been scored, for data that predates the projection. A
 * workspace with rows is left alone; the projection is kept current as it changes.
 */
export const backfillCompleteness = async (db: DatabaseAdapter) => {
  for (const workspace of await db.workspaces.listWorkspaces()) {
    if ((await db.completeness.overview(workspace.id, {})).length > 0) continue;
    await refreshAllCompleteness(db, workspace.id);
  }
};
