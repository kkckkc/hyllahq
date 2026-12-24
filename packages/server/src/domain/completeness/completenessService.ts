import { scopeKey, type ValueScope } from '../values/valueScope';
import { isDeferred } from '../../utils/deferredRefresh';
import type { DatabaseAdapter } from '../../db/database';
import { loadChannelDelivery } from '../assets/channelAssetService';
import { resolveAssets } from '../assets/resolveAssets';
import { effectiveAttributeIds, effectiveRequirements } from '../entities/familyRules';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { markQualityStale } from '../quality/markStale';
import { markReadinessStale } from '../readiness/markStale';
import type { CompletenessRow } from './db/completenessDatabase';

/** The entity followed by its ancestors, so values inherited from variant parents are found. */
export const chainOf = async (db: DatabaseAdapter, workspaceId: string, entity: EntityDb) => {
  const chain = [entity.id];
  let parent = entity.parent_id;
  while (parent !== null && !chain.includes(parent)) {
    chain.push(parent);
    parent = (await db.entities.getEntity(workspaceId, parent))?.parent_id ?? null;
  }
  return chain;
};

export const isEmpty = (value: unknown) =>
  value === null ||
  value === undefined ||
  value === '' ||
  (Array.isArray(value) && value.length === 0);

/** What every entity of a workspace is scored against, loaded once so a batch does not repeat it. */
export type CompletenessContext = Awaited<ReturnType<typeof loadCompletenessContext>>;

export const loadCompletenessContext = async (db: DatabaseAdapter, workspaceId: string) => {
  const [
    typeLinks,
    familyLinks,
    memberships,
    requirements,
    documentRequirements,
    attributes,
    channels,
    locales,
    roles,
    assetConfigs
  ] = await Promise.all([
    db.entities.listEntityTypeGroups(workspaceId),
    db.entities.listFamilyGroups(workspaceId),
    db.attributes.listMemberships(workspaceId),
    db.requirements.listRequirements(workspaceId),
    db.requirements.listDocumentRequirements(workspaceId),
    db.attributes.listAttributes(workspaceId, false),
    db.locales.listChannels(workspaceId),
    db.locales.listLocales(workspaceId),
    db.assetLinks.listRoles(workspaceId),
    db.assetDelivery.listChannelConfigs(workspaceId)
  ]);
  return {
    typeLinks,
    familyLinks,
    memberships,
    requirements,
    documentRequirements,
    attributes: new Map(attributes.map(attribute => [attribute.id, attribute])),
    channels,
    enabled: new Set(locales.filter(locale => locale.enabled).map(locale => locale.code)),
    singleRoles: new Set(roles.filter(role => role.single).map(role => role.code)),
    altRoles: new Set(roles.filter(role => role.alt_required).map(role => role.code)),
    // The channels with rules on their assets
    ruleChannels: new Set(
      assetConfigs.filter(config => config.rules.length > 0).map(config => config.channel_code)
    )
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
  /** The catalog whose content also counts: '' when not scopable, or the channel is in none. */
  valueCatalog: string;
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
        valueChannel: attribute.scopable ? channel.code : '',
        valueCatalog: attribute.scopable ? (channel.catalog_code ?? '') : ''
      });
    }
  }
  return cells;
};

/** What `missing` holds for an image that lacks alt text, with the id of its link after it. */
export const ALT_MISSING_PREFIX = 'asset_alt:';

type AltCell = {
  channel: string;
  rowLocale: string;
  linkId: string;
  filled: boolean;
};

/**
 * The alt text an entity must have: one cell per image it has in a role that requires alt text,
 * channel and enabled locale of the channel. Like a value, alt text counts only in the exact
 * locale, so a fallback does not make it complete, but the default of the image in it does.
 */
const requiredAltCells = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entity: EntityDb,
  context: CompletenessContext
): Promise<AltCell[]> => {
  if (context.altRoles.size === 0) return [];
  const chain = await chainOf(db, workspaceId, entity);
  const [links, hidden] = await Promise.all([
    db.assetLinks.listLinks(workspaceId, chain),
    db.assetLinks.listHidden(workspaceId, chain)
  ]);
  const wanted = resolveAssets({
    chain,
    links,
    hidden,
    singleRoles: context.singleRoles
  }).filter(({ link, effective }) => effective && context.altRoles.has(link.role_code));
  if (wanted.length === 0) return [];
  const images = new Set<string>();
  for (const assetId of new Set(wanted.map(({ link }) => link.asset_id))) {
    if ((await db.assets.getAsset(workspaceId, assetId))?.kind === 'image') images.add(assetId);
  }
  const imageLinks = wanted.filter(({ link }) => images.has(link.asset_id));
  const alt = await db.assetLinks.listAlt(
    workspaceId,
    imageLinks.map(({ link }) => link.id)
  );
  const defaults = await db.assets.listDefaultAlt(workspaceId, [...images]);
  const hasDefault = new Set(defaults.map(entry => `${entry.asset_id}\u0000${entry.locale}`));
  const has = new Set(alt.map(entry => `${entry.link_id}\u0000${entry.locale}`));
  const cells: AltCell[] = [];
  for (const channel of context.channels) {
    for (const rowLocale of channel.locale_codes
      .filter(code => context.enabled.has(code))
      .toSorted()) {
      for (const { link } of imageLinks) {
        cells.push({
          channel: channel.code,
          rowLocale,
          linkId: link.id,
          filled:
            has.has(`${link.id}\u0000${rowLocale}`) ||
            hasDefault.has(`${link.asset_id}\u0000${rowLocale}`)
        });
      }
    }
  }
  return cells;
};

/** What `missing` holds for a rule on assets that is not met, with the id of the rule after it. */
export const RULE_MISSING_PREFIX = 'asset_rule:';

type RuleCell = {
  channel: string;
  rowLocale: string;
  ruleId: string;
  filled: boolean;
};

/**
 * The rules on assets an entity must meet: one cell per rule of a channel and enabled locale of the
 * channel, filled when the assets the entity delivers to the channel satisfy it.
 */
const requiredRuleCells = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entity: EntityDb,
  context: CompletenessContext
): Promise<RuleCell[]> => {
  const cells: RuleCell[] = [];
  for (const channel of context.channels) {
    if (!context.ruleChannels.has(channel.code)) continue;
    const locales = channel.locale_codes.filter(code => context.enabled.has(code)).toSorted();
    if (locales.length === 0) continue;
    const { rules } = await loadChannelDelivery(
      db,
      workspaceId,
      entity.id,
      channel.code,
      locales[0]!
    );
    for (const rowLocale of locales) {
      for (const { rule, passed } of rules) {
        cells.push({ channel: channel.code, rowLocale, ruleId: rule.id, filled: passed });
      }
    }
  }
  return cells;
};

/** Where a value fills a cell: at the channel, for the catalog of the channel, or shared. */
export const scopesOfCell = ({
  valueLocale: locale,
  valueCatalog: catalog,
  valueChannel: channel
}: RequiredCell): ValueScope[] => [
  { locale, catalog: '', channel },
  { locale, catalog, channel: '' },
  { locale, catalog: '', channel: '' }
];

/**
 * Scores one entity. A value counts when the entity or a variant parent holds an active value at
 * the exact address, for the catalog of the channel, or shared. A locale fallback does not count, so a
 * missing translation shows as missing.
 */
export const scoreEntity = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entity: EntityDb,
  context: CompletenessContext
): Promise<CompletenessRow[]> => {
  const cells = requiredCells(context, entity);
  const altCells = await requiredAltCells(db, workspaceId, entity, context);
  const ruleCells = await requiredRuleCells(db, workspaceId, entity, context);
  if (cells.length === 0 && altCells.length === 0 && ruleCells.length === 0) return [];

  const chain = await chainOf(db, workspaceId, entity);
  const filled = new Set(
    (await db.values.listCandidates(workspaceId, chain))
      .filter(candidate => candidate.state === 'active' && !isEmpty(candidate.value))
      .map(candidate => `${candidate.attribute_id}\u0000${scopeKey(candidate)}`)
  );
  const has = (cell: RequiredCell) =>
    scopesOfCell(cell).some(scope => filled.has(`${cell.attributeId}\u0000${scopeKey(scope)}`));

  const rows = new Map<string, CompletenessRow>();
  const rowOf = (channel: string, locale: string) => {
    const key = `${channel}\u0000${locale}`;
    const row = rows.get(key) ?? {
      channel,
      locale,
      required: 0,
      filled: 0,
      missing: []
    };
    rows.set(key, row);
    return row;
  };
  for (const cell of cells) {
    const row = rowOf(cell.channel, cell.rowLocale);
    row.required += 1;
    if (has(cell)) row.filled += 1;
    else row.missing.push(cell.attributeId);
  }
  for (const cell of altCells) {
    const row = rowOf(cell.channel, cell.rowLocale);
    row.required += 1;
    if (cell.filled) row.filled += 1;
    else row.missing.push(`${ALT_MISSING_PREFIX}${cell.linkId}`);
  }
  for (const cell of ruleCells) {
    const row = rowOf(cell.channel, cell.rowLocale);
    row.required += 1;
    if (cell.filled) row.filled += 1;
    else row.missing.push(`${RULE_MISSING_PREFIX}${cell.ruleId}`);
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
  context?: CompletenessContext,
  /** False when the caller marks the whole workspace, which then waits for single edits. */
  markReadiness = true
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
  // What changes completeness can change quality, which the job server scores later
  await markQualityStale(db, workspaceId, { entityIds: [entityId] });
  if (markReadiness) await markReadinessStale(db, workspaceId, { entityIds: [entityId] });
};

/** Rescores the entities and every one below them, which inherit their assets, each once. */
export const refreshCompletenessBelow = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityIds: readonly string[]
) => {
  if (entityIds.length === 0) return;
  const context = await loadCompletenessContext(db, workspaceId);
  // A set also visits what is added to it while it is iterated
  const ids = new Set(entityIds);
  for (const id of ids) {
    const children = await db.entities.listEntities(workspaceId, { parent_id: id });
    for (const child of children) ids.add(child.id);
  }
  for (const id of ids) await refreshCompleteness(db, workspaceId, id, context);
};

/** Rescores every entity, for when requirements, channels or locales change. */
export const refreshAllCompleteness = async (db: DatabaseAdapter, workspaceId: string) => {
  if (isDeferred('completeness')) return;
  const context = await loadCompletenessContext(db, workspaceId);
  for (const entity of await db.entities.listEntities(workspaceId, {})) {
    await db.completeness.replaceForEntity(
      workspaceId,
      entity.id,
      await scoreEntity(db, workspaceId, entity, context)
    );
  }
  await markQualityStale(db, workspaceId);
  await markReadinessStale(db, workspaceId);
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
