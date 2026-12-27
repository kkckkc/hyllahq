import { authorize } from '@hyllahq/api-types/permissions';
import { createHash } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import type { PublicationIssue, ReleasePolicy } from '@hyllahq/api-types/releasesContract';
import type { DatabaseAdapter } from '../../db/database';
import { MODEL_READS, withCachedReads } from '../../db/cachedReads';
import { resolveSelection } from '../bulkActions/selection';
import { loadCompletenessContext } from '../completeness/completenessService';
import type { DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import { checkDelivery } from '../deliveries/deliveryValidation';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { PermanentJobError } from '../jobs/jobRetry';
import { readinessOf } from '../readiness/readinessService';
import {
  type ExportedEntity,
  exportEntityValues,
  exportExtras,
  isExportedAt,
  loadExportShaping
} from '../variants/flattenExport';
import { captureAccess } from './releaseAccess';
import { resolveCriteria } from './releaseCriteria';
import { lineageOf, releaseLocaleMatches } from './releaseJob';
import type {
  PlannedTarget,
  PublicationData,
  ReleaseRequest,
  ResolvedCriteria
} from './db/releasesDatabase';

const stableJson = (value: unknown) =>
  JSON.stringify(value, (_key, item: unknown) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return item;
    return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)));
  });

export const fingerprint = (value: unknown) =>
  createHash('sha256').update(stableJson(value)).digest('hex');

export const targetVersion = (target: DeliveryTargetDb) =>
  fingerprint([
    target.id,
    target.locale,
    target.enabled,
    target.method,
    target.format,
    target.config,
    target.secret_encrypted,
    target.validation_rules,
    target.owner_user_id,
    target.reach,
    // Left out when there is none, so that plans made before templates existed stay valid
    ...(target.output_template === null ? [] : [target.output_template])
  ]);

export const describeTarget = ({ method, config, amazon, merchant }: DeliveryTargetDb) => {
  switch (method) {
    case 'google_merchant':
      return `Merchant Center ${merchant?.merchant_id ?? ''}`.trim();
    case 'amazon':
      return `Amazon ${amazon?.seller_id ?? ''}`.trim();
    case 'file':
      return 'file';
    case 'http': {
      const url = new URL(config.url!);
      return url.origin + url.pathname;
    }
    case 's3':
      return [config.endpoint, config.bucket, config.prefix].filter(Boolean).join('/');
    case 'sftp':
      return [config.host, config.port, config.path].filter(Boolean).join(':');
  }
};

export const policyApplies = (policy: ReleasePolicy, products: number) =>
  policy !== null && (policy.above_products === null || products > policy.above_products);

export const publicationOf = (row: { publication: string | null }) =>
  row.publication === null ? null : (JSON.parse(row.publication) as PublicationData);

export const buildPublication = async (
  tx: DatabaseAdapter,
  request: ReleaseRequest,
  plan: PublicationData,
  signal: AbortSignal
) => {
  const db = withCachedReads(tx, MODEL_READS);
  const at = new Date();
  const access = await captureAccess(db, request, at);
  const { workspace_id: workspace, channel_code: code, locale, selection } = request;
  const channel = await db.locales.getChannel(workspace, code);
  if (!channel || !releaseLocaleMatches(channel.locale_codes, locale)) {
    throw new PermanentJobError('The channel or its release locale is gone');
  }

  // While it waits for reviews the products are settled, whatever the criteria match by then
  const settled = plan.state === 'waiting_reviews';
  const resolved =
    settled || selection.ids !== undefined
      ? null
      : await resolveCriteria(db, access, request, channel);
  const products = settled
    ? plan.product_ids
    : (resolved?.products ??
      (await resolveSelection(db, access, workspace, {
        entity_type_id: selection.entity_type_id,
        ids: selection.ids
      })));
  const excluded = new Set(plan.options.exclusions);
  const selected = new Set(products.filter(id => !excluded.has(id)));
  const entities = await db.entities.listEntities(workspace, {
    entity_type_id: selection.entity_type_id,
    root_ids: [...selected]
  });
  const byId = new Map(entities.map(entity => [entity.id, entity]));
  const memberships = Map.groupBy(
    await db.catalogs.listEffectiveForEntities(
      workspace,
      entities.map(entity => entity.id)
    ),
    row => row.entity_id
  );
  const eligible = (entity: EntityDb) => {
    const catalogs = (memberships.get(entity.id) ?? []).map(row => row.catalog_code);
    return (
      (channel.catalog_code === null || catalogs.includes(channel.catalog_code)) &&
      authorize(access, 'data.view', { catalogs })
    );
  };
  const parents = new Set(entities.map(entity => entity.parent_id));
  const shaping = await loadExportShaping(db, channel, locale);
  const issues: PublicationIssue[] = [];
  const exported = new Map<string, EntityDb[]>();
  const rootByEntity = new Map<string, string>();
  const reviewIds = new Set<string>();
  for (const entity of entities) {
    const { active, root, depth } = lineageOf(entity, byId);
    if (
      !eligible(entity) ||
      !active ||
      !isExportedAt(depth, channel.syndication_level ?? 0, parents.has(entity.id))
    )
      continue;
    const group = exported.get(root) ?? [];
    group.push(entity);
    exported.set(root, group);
    rootByEntity.set(entity.id, root);
    for (
      let ancestor: EntityDb | undefined = entity;
      ancestor;
      ancestor = byId.get(ancestor.parent_id ?? '')
    ) {
      reviewIds.add(ancestor.id);
    }
  }
  const pending =
    plan.options.timing.mode === 'after_reviews'
      ? await db.changeRequests.countPending(
          workspace,
          [...reviewIds],
          { catalog: channel.catalog_code ?? '', channel: code },
          ['', ...shaping.locales]
        )
      : 0;
  if (pending > 0 && plan.state === 'waiting_reviews') return { pending } as const;

  const completeness = await loadCompletenessContext(db, workspace);
  const rows: ExportedEntity[] = [];
  let ineligible = 0;
  let not_ready = 0;
  for (const [index, product] of products.entries()) {
    if (index % 25 === 0) await setImmediate();
    signal.throwIfAborted();
    const group = exported.get(product);
    if (!group || !selected.has(product)) {
      if (!excluded.has(product)) ineligible += 1;
      issues.push({
        product_id: product,
        entity_id: product,
        target_id: null,
        reason: { kind: excluded.has(product) ? 'excluded' : 'ineligible' }
      });
      continue;
    }
    const [readiness] = await readinessOf(db, workspace, product, access, {
      channel: code,
      locale,
      exported: group.map(entity => entity.id),
      context: completeness,
      taxonomy: shaping.taxonomy
    });
    for (const issue of readiness?.issues ?? []) {
      for (const entity_id of issue.entity_ids) {
        issues.push({
          product_id: product,
          entity_id,
          target_id: null,
          reason: { kind: 'readiness', issue: { ...issue, entity_ids: [entity_id] } }
        });
      }
    }
    if (readiness?.status === 'blocked') {
      not_ready += 1;
      continue;
    }
    const shaped: ExportedEntity[] = [];
    for (const entity of group) {
      shaped.push({
        entity_id: entity.id,
        level: lineageOf(entity, byId).depth,
        values: await exportEntityValues(db, shaping, entity.id),
        ...(await exportExtras(db, shaping, entity.id, rootByEntity.get(entity.id)!))
      });
    }
    // A check on values the user cannot read is not among the issues, but holds the product back
    if (shaped.some(row => row.failed_checks)) {
      not_ready += 1;
      issues.push({
        product_id: product,
        entity_id: product,
        target_id: null,
        reason: { kind: 'ineligible' }
      });
      continue;
    }
    rows.push(...shaped);
  }
  rows.sort((a, b) => a.entity_id.localeCompare(b.entity_id));

  const targets: PlannedTarget[] = [];
  const sent = new Set<string>();
  for (const id of [...new Set(plan.options.targets)].sort()) {
    const target = await db.deliveries.getTarget(workspace, code, id);
    // GDSN and Amazon targets send changes, which a release does not do
    const available =
      target?.enabled &&
      target.locale === locale &&
      target.format !== 'gdsn_xml' &&
      target.format !== 'amazon_listings';
    const validation = available ? checkDelivery(rows, target) : null;
    const rejected = new Set(validation?.rejections.map(row => rootByEntity.get(row.entity_id)));
    const accepted = available
      ? rows.filter(row => !rejected.has(rootByEntity.get(row.entity_id)))
      : [];
    for (const rejection of validation?.rejections ?? []) {
      issues.push({
        product_id: rootByEntity.get(rejection.entity_id)!,
        entity_id: rejection.entity_id,
        target_id: id,
        reason: { kind: 'validation', rejection }
      });
    }
    for (const row of accepted) sent.add(row.entity_id);
    targets.push({
      id,
      name: target?.name ?? plan.targets.find(item => item.id === id)?.name ?? id,
      destination: target === null ? '' : describeTarget(target),
      format: target?.format ?? 'json',
      records: accepted.length,
      status: !available ? 'failed' : accepted.length > 0 ? 'pending' : 'skipped',
      run_id: null,
      version: available ? targetVersion(target) : null,
      entity_ids: accepted.map(row => row.entity_id),
      rejections: validation?.rejections ?? []
    });
  }
  const snapshot = rows.filter(row => sent.has(row.entity_id));
  const sentProducts = new Set(snapshot.map(row => rootByEntity.get(row.entity_id)));
  const policy = await db.releases.getPolicy(workspace);
  const approval_role =
    policy !== null && policyApplies(policy, sentProducts.size) ? policy.role_id : null;
  const approval_label =
    approval_role === null
      ? null
      : ((await db.workspaces.getRole(workspace, approval_role))?.label ?? null);
  const criteria: ResolvedCriteria | undefined =
    resolved === null
      ? undefined
      : { ...resolved.criteria, matched: products.length, ineligible, not_ready };
  const sequence = await db.values.currentSequence(workspace);
  return {
    pending,
    products,
    criteria,
    targets,
    issues,
    fingerprint: fingerprint([products, targets, issues, snapshot]),
    capture: {
      captured_at: at,
      selected_products: products.length,
      excluded_products: products.length - sentProducts.size,
      records: snapshot.length,
      snapshot: JSON.stringify(snapshot),
      roots: Object.fromEntries(
        snapshot.map(row => [row.entity_id, rootByEntity.get(row.entity_id)!])
      ),
      versions: snapshot.map(({ entity_id }) => ({ entity_id, sequence }))
    },
    approval_role,
    approval_label,
    previous_release_id: await db.releases.previousPublished(workspace, code, locale, request.id)
  };
};

export const comparePublication = (current: ExportedEntity[], previous: ExportedEntity[]) => {
  const before = new Map(previous.map(row => [row.entity_id, row]));
  const after = new Map(current.map(row => [row.entity_id, row]));
  return [...new Set([...before.keys(), ...after.keys()])].sort().flatMap(entity_id => {
    const old = before.get(entity_id);
    const next = after.get(entity_id);
    if (stableJson(old) === stableJson(next)) return [];
    return [
      {
        entity_id,
        kind:
          old === undefined
            ? ('added' as const)
            : next === undefined
              ? ('removed' as const)
              : ('changed' as const),
        before: old?.values ?? null,
        after: next?.values ?? null
      }
    ];
  });
};
