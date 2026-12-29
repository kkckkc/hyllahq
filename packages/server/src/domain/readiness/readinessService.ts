import { authorize } from '@hyllahq/api-types/permissions';
import { dateOf } from '@hyllahq/api-types/assetRights';
import type { Access } from '@hyllahq/api-types/permissions';
import type { ChannelReadiness, Rejection } from '@hyllahq/api-types/readinessContract';
import type { DatabaseAdapter } from '../../db/database';
import { loadChannelDelivery } from '../assets/channelAssetService';
import {
  ALT_MISSING_PREFIX,
  isEmpty,
  loadCompletenessContext,
  RULE_MISSING_PREFIX,
  scoreEntity
} from '../completeness/completenessService';
import { exportTaxonomy } from '../categories/taxonomy/exportTaxonomy';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import type { ChannelDb } from '../locales/db/localesDatabase';
import type { ChannelRejectionDb } from '../rejections/db/rejectionsDatabase';
import {
  attributeToFix,
  judge,
  judgedLocales,
  judgedOn,
  loadChecks,
  mayKnow
} from '../rules/ruleChecks';
import { ruleIssues } from '../validation/valueIssues';
import { entityChain, type ReadValue, readValues, subtree } from '../values/valueService';
import { isExportedAt } from '../variants/flattenExport';
import {
  isViewable,
  recordCatalogs,
  type ValueReach,
  viewableLocales,
  viewableValues
} from '../workspace/recordAccess';
import { channelScope, type LeftOutBy } from '../channels/channelScope';
import { archivedComponentFinder } from './archivedComponents';
import { assetEntriesOf, assetStatus, requiredAssets } from './assetRequirements';
import {
  appliesToLocale,
  issueOf,
  mergeIssues,
  type RecordIssue,
  statusOf
} from './readinessIssues';

export const toApiRejection = (rejection: ChannelRejectionDb): Rejection => ({
  id: rejection.id,
  channel: rejection.channel_code,
  entity_id: rejection.entity_id,
  locale: rejection.locale,
  field: rejection.field,
  code: rejection.code,
  reason: rejection.reason,
  created_at: rejection.created_at.toISOString()
});

/** The record's place in its tree: its ancestors, and the records below it with their depth. */
export type RecordTree = Awaited<ReturnType<typeof loadRecordTree>>;

export const loadRecordTree = async (db: DatabaseAdapter, workspaceId: string, id: string) => {
  const chain = await entityChain(db, workspaceId, id);
  const rootId = chain[chain.length - 1]!;
  const depth = chain.length - 1;
  const below = new Map<string, EntityDb>();
  for (const entityId of await subtree(db, workspaceId, id)) {
    below.set(entityId, (await db.entities.getEntity(workspaceId, entityId))!);
  }
  const depths = new Map<string, number>([[id, depth]]);
  const depthOf = (entityId: string): number => {
    const known = depths.get(entityId);
    if (known !== undefined) return known;
    const result = depthOf(below.get(entityId)!.parent_id!) + 1;
    depths.set(entityId, result);
    return result;
  };
  const parents = new Set([...below.values()].flatMap(entity => entity.parent_id ?? []));
  return { id, chain, rootId, depth, below, depthOf, parents };
};

/**
 * The records a channel that syndicates the level is sent of the record: those below it, itself
 * included, that the export holds, or the ancestor at the level when the record is below it.
 */
export const exportedOf = (tree: RecordTree, level: number): string[] => {
  if (tree.depth > level) return [tree.chain[tree.chain.length - 1 - level]!];
  return [...tree.below.keys()].filter(id =>
    isExportedAt(tree.depthOf(id), level, tree.parents.has(id))
  );
};

/** Those of the records that the channel's catalog holds and its conditions let through, with the catalogs each is in. */
export const sentToChannel = async (
  db: DatabaseAdapter,
  workspaceId: string,
  channel: ChannelDb,
  ids: string[]
) => {
  const memberships = Map.groupBy(
    await db.catalogs.listEffectiveForEntities(workspaceId, ids),
    row => row.entity_id
  );
  const leftOutBy = await channelScope(db, channel, ids);
  return ids
    .map(id => ({ id, catalogs: (memberships.get(id) ?? []).map(row => row.catalog_code) }))
    .filter(({ id, catalogs }) => leftOutBy(id, catalogs) === null);
};

/** The enabled locales of the channel the caller can read on the record; `''` when it has none. */
const channelLocales = (channel: ChannelDb, enabled: Set<string>, readable: 'all' | string[]) => {
  const locales = channel.locale_codes.filter(code => enabled.has(code)).toSorted();
  return locales.length === 0 ? [''] : locales.filter(locale => isViewable(readable, locale));
};

/** What limits which channel and locale is looked at, and what is known already. */
type ReadinessScope = {
  channel?: string;
  locale?: string;
  exported?: string[];
  context?: Awaited<ReturnType<typeof loadCompletenessContext>>;
  taxonomy?: ReturnType<typeof exportTaxonomy>;
};

type ChannelFindings = {
  channel: string;
  included: boolean;
  left_out_by: LeftOutBy | null;
  level: number;
  locales: string[];
  exported: string[];
  /** For each record on its own, before those that share an issue are merged */
  issues: RecordIssue[];
  passed: number;
};

/** What `readinessOf` is made of: the issues of every record a channel is sent. */
export const findIssues = async (
  db: DatabaseAdapter,
  workspaceId: string,
  id: string,
  access: Access,
  scope?: ReadinessScope
): Promise<ChannelFindings[]> => {
  const tree = await loadRecordTree(db, workspaceId, id);
  const context = scope?.context ?? (await loadCompletenessContext(db, workspaceId));
  // Each exported record can have different catalog and value reach.
  const reaches = new Map<string, Promise<ValueReach>>();
  const readableOf = (entityId: string) => {
    const reach = reaches.get(entityId) ?? viewableValues(db, access, workspaceId, entityId);
    reaches.set(entityId, reach);
    return reach;
  };
  const readableLocales = await viewableLocales(db, access, workspaceId, id);
  const catalogs = (await recordCatalogs(db, workspaceId, id)) ?? [];

  const entities = new Map<string, EntityDb>();
  const entityOf = async (entityId: string) => {
    const known = entities.get(entityId) ?? tree.below.get(entityId);
    if (known !== undefined) return known;
    const entity = (await db.entities.getEntity(workspaceId, entityId))!;
    entities.set(entityId, entity);
    return entity;
  };
  const scores = new Map<string, Awaited<ReturnType<typeof scoreEntity>>>();
  const scoreOf = async (entityId: string) => {
    const known = scores.get(entityId);
    if (known !== undefined) return known;
    const rows = await scoreEntity(db, workspaceId, await entityOf(entityId), context);
    scores.set(entityId, rows);
    return rows;
  };
  const values = new Map<string, Promise<ReadValue[]>>();
  const valuesOf = (entityId: string, locale: string, channel: string) => {
    const key = `${entityId}\u0000${locale}\u0000${channel}`;
    const known = values.get(key);
    if (known !== undefined) return known;
    const loaded = readableOf(entityId).then(readable =>
      readValues(db, workspaceId, entityId, { locale, channel }, { readable })
    );
    values.set(key, loaded);
    return loaded;
  };
  // A check is judged on everything the channel is sent, also what the user cannot read
  const sentValues = new Map<string, Promise<ReadValue[]>>();
  const sentOf = (entityId: string, locale: string, channel: string) => {
    if (access.isAdmin) return valuesOf(entityId, locale, channel);
    const key = `${entityId}\u0000${locale}\u0000${channel}`;
    const loaded =
      sentValues.get(key) ?? readValues(db, workspaceId, entityId, { locale, channel });
    sentValues.set(key, loaded);
    return loaded;
  };
  const checks = await loadChecks(db, workspaceId);
  // A value is checked once, however many records inherit it or locales fall back to it
  const checked = new Map<string, Promise<{ errors: string[]; warnings: string[] }>>();
  const checkValue = (value: ReadValue) => {
    const { entity_id, locale, channel } = value.from;
    const key = `${entity_id}\u0000${value.attribute_id}\u0000${locale}\u0000${channel}`;
    const known = checked.get(key);
    if (known !== undefined) return known;
    const attribute = context.attributes.get(value.attribute_id);
    const result =
      attribute === undefined
        ? Promise.resolve({ errors: [], warnings: [] })
        : ruleIssues(db, workspaceId, entity_id, attribute, {
            value: value.value,
            locale,
            channel
          });
    checked.set(key, result);
    return result;
  };

  const archivedComponentsOf = archivedComponentFinder(db, workspaceId, access);

  const result: ChannelFindings[] = [];
  for (const channel of context.channels.toSorted((a, b) => a.label.localeCompare(b.label))) {
    if (scope?.channel !== undefined && scope.channel !== channel.code) continue;
    const level = channel.syndication_level ?? 0;
    const candidates = scope?.exported ?? exportedOf(tree, level);
    const exported = (await sentToChannel(db, workspaceId, channel, candidates))
      .filter(record => authorize(access, 'data.view', { catalogs: record.catalogs }))
      .map(record => record.id);
    const locales =
      scope?.locale === undefined
        ? channelLocales(channel, context.enabled, readableLocales)
        : [scope.locale];
    const left_out_by = (await channelScope(db, channel, [id]))(id, catalogs);
    const included = left_out_by === null;
    if (!included) {
      result.push({
        channel: channel.code,
        included,
        left_out_by,
        level,
        locales,
        exported,
        issues: [],
        passed: 0
      });
      continue;
    }

    const issues: RecordIssue[] = [];
    let passed = 0;
    const categoriesOf = !channel.requires_category
      ? null
      : (scope?.taxonomy ??
        exportTaxonomy(db, channel, { entityIds: [...new Set([...tree.chain, ...exported])] }));
    for (const entityId of exported) {
      // Required values, alt text and rules on assets, as completeness scores them
      const rows = (await scoreOf(entityId)).filter(
        row => row.channel === channel.code && (row.locale === '' || locales.includes(row.locale))
      );
      const ruleMessages = new Map<string, string>();
      if (rows.some(row => row.missing.some(id => id.startsWith(RULE_MISSING_PREFIX)))) {
        const delivery = await loadChannelDelivery(
          db,
          workspaceId,
          entityId,
          channel.code,
          locales[0] ?? ''
        );
        for (const { rule, message } of delivery.rules) ruleMessages.set(rule.id, message);
      }
      for (const row of rows) {
        passed += row.filled;
        for (const missing of row.missing) {
          if (missing.startsWith(ALT_MISSING_PREFIX)) {
            issues.push(
              issueOf({
                severity: 'warning',
                code: 'alt_text',
                entity_id: entityId,
                locale: row.locale || null,
                asset_link_id: missing.slice(ALT_MISSING_PREFIX.length)
              })
            );
          } else if (missing.startsWith(RULE_MISSING_PREFIX)) {
            const ruleId = missing.slice(RULE_MISSING_PREFIX.length);
            issues.push(
              issueOf({
                severity: 'blocking',
                code: 'asset_rule',
                entity_id: entityId,
                asset_rule_id: ruleId,
                message: ruleMessages.get(ruleId) ?? null
              })
            );
          } else {
            const attribute = context.attributes.get(missing);
            if (attribute === undefined) continue;
            const locale = attribute.localizable && row.locale !== '' ? row.locale : null;
            // The export still holds a value a fallback locale supplies
            const sent = (await valuesOf(entityId, row.locale, channel.code)).find(
              value => value.attribute_id === missing
            );
            const fallback = sent !== undefined && !isEmpty(sent.value) ? sent.fallback : null;
            issues.push(
              issueOf({
                severity: fallback === null ? 'blocking' : 'warning',
                code: fallback === null ? 'required' : 'fallback',
                entity_id: entityId,
                attribute_id: missing,
                locale,
                fallback_locale: fallback?.locale ?? null
              })
            );
          }
        }
      }

      // Assets the channel needs of the record; the others only count towards quality
      const required = requiredAssets(
        context.assetRequirements,
        await entityOf(entityId),
        channel.code
      ).filter(requirement => requirement.blocking);
      if (required.length > 0) {
        const today = dateOf(new Date());
        const delivery = await loadChannelDelivery(
          db,
          workspaceId,
          entityId,
          channel.code,
          locales[0] ?? ''
        );
        const entries = assetEntriesOf(delivery.entries);
        for (const requirement of required) {
          const { status, expires, found } = assetStatus(entries, requirement, today);
          if (status === 'ok') {
            passed += 1;
            continue;
          }
          if (status === 'expiring') passed += 1;
          issues.push(
            issueOf({
              severity: status === 'expiring' ? 'warning' : 'blocking',
              code: 'asset',
              entity_id: entityId,
              asset_role: requirement.role_code,
              asset_kind: requirement.kind,
              asset_status: status,
              asset_expires: expires,
              asset_required: requirement.min_count,
              asset_found: found
            })
          );
        }
      }

      if (categoriesOf !== null) {
        if ((await categoriesOf(entityId)).missing_category) {
          issues.push(issueOf({ severity: 'blocking', code: 'category', entity_id: entityId }));
        } else passed += 1;
      }

      // A bundle or kit cannot go out while it holds an archived record
      for (const component of await archivedComponentsOf(entityId)) {
        issues.push(
          issueOf({
            severity: 'blocking',
            code: 'archived_component',
            entity_id: entityId,
            component_id: component.id,
            component_title: component.title
          })
        );
      }

      // Rules the values that would be sent break
      for (const locale of locales) {
        for (const value of await valuesOf(entityId, locale, channel.code)) {
          if (isEmpty(value.value)) continue;
          const { errors, warnings } = await checkValue(value);
          const localizable = context.attributes.get(value.attribute_id)?.localizable === true;
          const at = {
            entity_id: entityId,
            attribute_id: value.attribute_id,
            locale: localizable ? (scope?.locale ?? value.from.locale) || null : null
          };
          for (const message of errors) {
            issues.push(issueOf({ severity: 'blocking', code: 'invalid', message, ...at }));
          }
          for (const message of warnings) {
            issues.push(issueOf({ severity: 'warning', code: 'rule_warning', message, ...at }));
          }
        }
      }

      // Rules that check what would be sent
      const entity = checks.length === 0 ? null : await entityOf(entityId);
      for (const check of checks) {
        if (check.entity_type_id !== entity?.entity_type_id) continue;
        if (!check.channels.includes(channel.code)) continue;
        for (const locale of judgedLocales(check, locales)) {
          const sent = await sentOf(entityId, locale, channel.code);
          const { applies, failed } = judge(check, entity, sent);
          if (!applies || !mayKnow(check, locale, sent, await readableOf(entityId))) continue;
          if (failed.length === 0) {
            passed += 1;
            continue;
          }
          issues.push(
            issueOf({
              severity: check.severity,
              code: 'check',
              entity_id: entityId,
              attribute_id: attributeToFix(check, failed),
              locale: check.localized ? locale || null : null,
              message: check.message,
              rule_id: check.id,
              rule_name: check.name,
              reads: judgedOn(check, locale, sent)
            })
          );
        }
      }
    }

    // What the channel refused
    const fields = new Map(channel.attribute_mappings.map(m => [m.target_field, m.attribute_id]));
    for (const rejection of await db.rejections.listRejections(
      workspaceId,
      exported,
      channel.code
    )) {
      const field = rejection.field;
      const attributeId =
        field === null
          ? null
          : (fields.get(field) ?? (context.attributes.has(field) ? field : null));
      issues.push(
        issueOf({
          severity: 'blocking',
          code: 'rejected',
          entity_id: rejection.entity_id,
          attribute_id: attributeId,
          locale: rejection.locale || null,
          message: rejection.reason,
          rejection: toApiRejection(rejection)
        })
      );
    }

    const visibleIssues: RecordIssue[] = [];
    for (const issue of issues) {
      if (
        (issue.locale === null ||
          (locales.includes(issue.locale) &&
            isViewable(
              await viewableLocales(db, access, workspaceId, issue.entity_id),
              issue.locale
            ))) &&
        (issue.attribute_id === null ||
          (await readableOf(issue.entity_id))(issue.attribute_id, issue.locale ?? ''))
      ) {
        visibleIssues.push(issue);
      }
    }
    result.push({
      channel: channel.code,
      included,
      left_out_by,
      level,
      locales,
      exported,
      issues: visibleIssues,
      passed
    });
  }
  return result;
};

/**
 * Whether the record is ready for each channel: what blocks it or warns about it in every record
 * the channel is sent of it, per locale. Only what the caller can read is reported.
 */
export const readinessOf = async (
  db: DatabaseAdapter,
  workspaceId: string,
  id: string,
  access: Access,
  scope?: ReadinessScope
): Promise<ChannelReadiness[]> =>
  (await findIssues(db, workspaceId, id, access, scope)).map(
    ({ channel, included, left_out_by, level, locales, exported, issues, passed }) => {
      const merged = mergeIssues(issues);
      return {
        channel,
        included,
        left_out_by,
        status: statusOf(merged),
        level,
        locales: locales.map(locale => ({
          locale,
          status: statusOf(merged.filter(issue => appliesToLocale(issue, locale)))
        })),
        variants: exported.map(entity_id => ({
          entity_id,
          status: statusOf(merged.filter(issue => issue.entity_ids.includes(entity_id)))
        })),
        issues: merged,
        passed
      };
    }
  );
