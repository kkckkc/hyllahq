import { withLinkValues } from '../deliveries/linkValues';
import { channelScope, type LeftOutBy, outsideKind } from '../channels/channelScope';
import { sendsAssets } from '@hyllahq/api-types/deliveriesContract';
import { authorize } from '@hyllahq/api-types/permissions';
import { fingerprint, stableJson } from './fingerprint';
import { setImmediate } from 'node:timers/promises';
import {
  type PublicationIssue,
  publicationOptionFields,
  type ReleasePolicy
} from '@hyllahq/api-types/releasesContract';
import type { DatabaseAdapter } from '../../db/database';
import { resolveSelection } from '../bulkActions/selection';
import { loadCompletenessContext } from '../completeness/completenessService';
import type { SentFile } from '../assets/sentFiles';
import { assetsFolderOf } from '../deliveries/assetPaths';
import type { DeliveryTargetDb } from '../deliveries/db/deliveriesDatabase';
import { releaseProblem } from '../deliveries/deliveryFollows';
import { missingSourcesOf } from '../deliveries/missingSources';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import { PermanentJobError } from '../jobs/jobRetry';
import { readinessOf } from '../readiness/readinessService';
import {
  channelEntities,
  type ExportedEntity,
  exportEntityContent,
  exportExtras,
  isExportedAt,
  loadExportShaping,
  withFrozen
} from '../variants/flattenExport';
import { checkForReceiver, type ReleaseSchemas } from './receiverCheck';
import { captureAccess } from './releaseAccess';
import { resolveCriteria } from './releaseCriteria';
import { lineageOf, releaseLocaleMatches } from './releaseJob';
import { type HeldState, heldState, planRemoval, planTarget } from './targetPlan';
import type {
  PlannedTarget,
  PublicationData,
  RecordChange,
  ReleaseRequest,
  ResolvedCriteria
} from './db/releasesDatabase';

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
    ...(target.output_template === null ? [] : [target.output_template]),
    ...(target.amazon === null ? [] : [target.amazon]),
    ...(target.merchant === null ? [] : [target.merchant]),
    ...(assetsFolderOf(target) !== null
      ? [{ assets: target.assets, folder: target.assets_folder }]
      : target.output_template === null && sendsAssets(target)
        ? [{ assets: target.assets }]
        : [])
  ]);

export const describeTarget = ({ method, config, amazon, merchant }: DeliveryTargetDb) => {
  switch (method) {
    case 'google_merchant':
      return `Merchant Center ${merchant?.merchant_id ?? ''}`.trim();
    case 'amazon':
      return `Amazon ${amazon?.seller_id ?? ''}`.trim();
    case 'file':
      return 'file';
    case 'local':
      return ['local folder', config.path].filter(Boolean).join(': ');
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

const planDefaults = {
  complete: null,
  first: null,
  unchanged: null,
  removed: null,
  held_after: null,
  problem: null,
  missing_sources: []
};

/** The plan of a release, with the defaults of what older plans do not hold. */
export const publicationOf = (row: { publication: string | null }): PublicationData | null => {
  if (row.publication === null) return null;
  const plan = JSON.parse(row.publication) as PublicationData;
  return {
    ...plan,
    options: publicationOptionFields.parse(plan.options),
    targets: plan.targets.map(target => ({ ...planDefaults, ...target }))
  };
};

/**
 * Of a plan, apart from how many records a target ends up with, which archiving one changes too. A
 * target with a problem already differs by its status and version, and what it lacks is told by neither
 * older plans nor the products.
 */
const planFingerprint = (targets: readonly PlannedTarget[], ...content: unknown[]) =>
  fingerprint([
    targets.map(
      ({
        held_after: _after,
        removed: _removed,
        problem: _problem,
        missing_sources: _missing,
        ...target
      }) => target
    ),
    ...content
  ]);

/**
 * What a channel release holds and sends each target. All those of a release are built from the same
 * read snapshot, and count as made `at` the same time.
 */
export const buildPublication = async (
  db: DatabaseAdapter,
  request: ReleaseRequest,
  plan: PublicationData,
  at: Date,
  signal: AbortSignal,
  { schemas, publicAppUrl }: { schemas: ReleaseSchemas; publicAppUrl?: string | undefined }
) => {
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

  /** The targets that can be sent the release, and what each holds. */
  const readTargets = async () => {
    const found = new Map<string, { target: DeliveryTargetDb; state: HeldState }>();
    for (const id of new Set(plan.options.targets)) {
      const target = await db.deliveries.getTarget(workspace, code, id);
      if (target?.enabled && target.locale === locale && releaseProblem(target) === null) {
        found.set(id, { target, state: await heldState(db, target) });
      }
    }
    return found;
  };
  const describe = async (id: string, target: DeliveryTargetDb | undefined) => {
    const known = target ?? (await db.deliveries.getTarget(workspace, code, id));
    return {
      id,
      name: known?.name ?? plan.targets.find(item => item.id === id)?.name ?? id,
      destination: known === null ? '' : describeTarget(known),
      format: known?.format ?? ('json' as const),
      run_id: null,
      problem: null,
      missing_sources: [],
      version: target === undefined ? null : targetVersion(target)
    };
  };
  const changes: RecordChange[] = [];
  const targetIds = [...new Set(plan.options.targets)].sort();
  const unavailable = {
    ...planDefaults,
    records: 0,
    status: 'failed' as const,
    entity_ids: [],
    rejections: []
  };

  if (plan.options.action === 'remove') {
    const available = await readTargets();
    const targets: PlannedTarget[] = [];
    const removed = new Set<string>();
    const gone = new Set<string>();
    for (const id of targetIds) {
      const found = available.get(id);
      const described = await describe(id, found?.target);
      if (found === undefined) {
        targets.push({ ...described, ...unavailable });
        continue;
      }
      const {
        products: held,
        changes: taken,
        ...planned
      } = planRemoval(found.target, found.state, selected);
      changes.push(...taken);
      for (const product of held) removed.add(product);
      for (const entity of planned.entity_ids) gone.add(entity);
      targets.push({
        ...described,
        ...planned,
        records: planned.removed,
        status: planned.removed > 0 ? 'pending' : 'unchanged',
        rejections: []
      });
    }
    const issues: PublicationIssue[] = products
      .filter(id => excluded.has(id))
      .map(id => ({
        product_id: id,
        entity_id: id,
        target_id: null,
        reason: { kind: 'excluded' }
      }));
    return {
      pending: 0,
      products,
      fill: [],
      criteria:
        resolved === null
          ? undefined
          : { ...resolved.criteria, matched: products.length, ineligible: 0, not_ready: 0 },
      targets,
      changes,
      issues,
      fingerprint: planFingerprint(targets, products),
      capture: {
        captured_at: at,
        selected_products: products.length,
        excluded_products: products.length - removed.size,
        records: gone.size,
        snapshot: null
      },
      sent: removed,
      previous_release_id: null
    };
  }

  /** The other products of the channel, when a target that holds nothing is to be sent them all. */
  const otherProducts = async () => {
    if (plan.options.first_release !== 'everything') return [];
    const targets = [...(await readTargets()).values()];
    if (!targets.some(({ state }) => state.held.length === 0)) return [];
    const known = new Set(products);
    return (await channelEntities(db, channel, access))
      .filter(entity => entity.parent_id === null && !known.has(entity.id))
      .map(entity => entity.id);
  };
  const fill = settled ? (plan.fill_ids ?? []) : await otherProducts();
  const entities = [
    ...(await db.entities.listEntities(workspace, {
      entity_type_id: selection.entity_type_id,
      root_ids: [...selected]
    })),
    ...(fill.length === 0 ? [] : await db.entities.listEntities(workspace, { root_ids: fill }))
  ];
  const byId = new Map(entities.map(entity => [entity.id, entity]));
  const memberships = Map.groupBy(
    await db.catalogs.listEffectiveForEntities(
      workspace,
      entities.map(entity => entity.id)
    ),
    row => row.entity_id
  );
  const catalogsOf = (entity: EntityDb) =>
    (memberships.get(entity.id) ?? []).map(row => row.catalog_code);
  const leftOutBy = await channelScope(
    db,
    channel,
    entities.map(entity => entity.id)
  );
  /** Products with a record that only the catalog or the conditions of the channel keep out. */
  const outside = new Map<string, LeftOutBy>();
  const parents = new Set(entities.map(entity => entity.parent_id));
  const shaping = await loadExportShaping(db, channel, locale);
  const issues: PublicationIssue[] = [];
  const exported = new Map<string, EntityDb[]>();
  const rootByEntity = new Map<string, string>();
  const reviewIds = new Set<string>();
  for (const entity of entities) {
    const { active, root, depth } = lineageOf(entity, byId);
    if (
      !authorize(access, 'data.view', { catalogs: catalogsOf(entity) }) ||
      !active ||
      !isExportedAt(depth, channel.syndication_level ?? 0, parents.has(entity.id))
    )
      continue;
    const reason = leftOutBy(entity.id, catalogsOf(entity));
    if (reason !== null) {
      // A product with a variant in the catalog is kept out by the conditions
      if (reason === 'conditions' || !outside.has(root)) outside.set(root, reason);
      continue;
    }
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
  if (pending > 0 && plan.state === 'waiting_reviews') return { pending, capture: undefined };

  const completeness = await loadCompletenessContext(db, workspace);
  const rows: ExportedEntity[] = [];
  let ineligible = 0;
  let not_ready = 0;
  for (const [index, product] of [...products, ...fill].entries()) {
    if (index % 25 === 0) await setImmediate();
    signal.throwIfAborted();
    const group = exported.get(product);
    const chosen = index < products.length;
    // Nobody asked for it by name, so there is nothing to explain
    if (!chosen && !group) continue;
    if (!group || (chosen && !selected.has(product))) {
      if (!excluded.has(product)) ineligible += 1;
      issues.push({
        product_id: product,
        entity_id: product,
        target_id: null,
        reason: {
          kind: excluded.has(product) ? 'excluded' : outsideKind(outside.get(product) ?? null)
        }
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
      if (chosen) not_ready += 1;
      continue;
    }
    const shaped: ExportedEntity[] = [];
    for (const entity of group) {
      shaped.push({
        entity_id: entity.id,
        level: lineageOf(entity, byId).depth,
        ...(await exportEntityContent(db, shaping, entity.id, 'all')),
        ...(await exportExtras(db, shaping, entity.id, rootByEntity.get(entity.id)!))
      });
    }
    // A check on values the user cannot read is not among the issues, but holds the product back
    if (shaped.some(row => row.failed_checks)) {
      if (chosen) not_ready += 1;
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
  const frozen = await withFrozen(db, shaping, rows);

  const available = await readTargets();
  // A product whose variants are exported is not among the records, but can be held back itself
  const rootOf = (id: string) => rootByEntity.get(id) ?? id;
  const selectedRows = frozen.filter(row => selected.has(rootOf(row.entity_id)));
  const targets: PlannedTarget[] = [];
  const sent = new Set<string>();
  const missingFor = missingSourcesOf(db, channel);
  for (const id of targetIds) {
    const found = available.get(id);
    const described = await describe(id, found?.target);
    if (found === undefined) {
      targets.push({ ...described, ...unavailable });
      continue;
    }
    const { target, state } = found;
    // Told once, and not for each product
    const missing_sources = await missingFor(target);
    if (missing_sources.length > 0) {
      const problem = 'missing_sources' as const;
      targets.push({ ...described, ...unavailable, version: null, problem, missing_sources });
      continue;
    }
    const candidates =
      plan.options.first_release === 'everything' && state.held.length === 0
        ? frozen
        : selectedRows;
    const checked = await checkForReceiver(
      db,
      target,
      state.held,
      candidates,
      schemas,
      publicAppUrl
    );
    if (checked === null) {
      targets.push({ ...described, ...unavailable, version: null, problem: 'schema_unavailable' });
      continue;
    }
    const { rejections, outdated } = checked;
    const rejected = new Set(rejections.map(row => rootOf(row.entity_id)));
    const accepted = checked.rows.filter(row => !rejected.has(rootOf(row.entity_id)));
    const {
      duplicates,
      changes: made,
      ...planned
    } = planTarget(target, state, accepted, rootOf, plan.options, outdated);
    changes.push(...made);
    const heldRoots = new Map(state.held.map(listing => [listing.entity_id, listing.root_id]));
    for (const rejection of [...rejections, ...duplicates]) {
      const { entity_id } = rejection;
      issues.push({
        product_id: rootByEntity.get(entity_id) ?? heldRoots.get(entity_id) ?? entity_id,
        entity_id,
        target_id: id,
        reason: { kind: 'validation', rejection }
      });
    }
    for (const row of accepted) sent.add(row.entity_id);
    targets.push({
      ...described,
      ...planned,
      records: planned.entity_ids.length,
      status:
        planned.entity_ids.length > 0 ? 'pending' : accepted.length > 0 ? 'unchanged' : 'skipped',
      rejections
    });
  }
  const snapshot = frozen.filter(row => sent.has(row.entity_id));
  const sentProducts = new Set(snapshot.map(row => rootOf(row.entity_id)));
  const filled = [...sentProducts].filter(id => !selected.has(id)).length;
  const criteria: ResolvedCriteria | undefined =
    resolved === null
      ? undefined
      : { ...resolved.criteria, matched: products.length, ineligible, not_ready };
  const sequence = await db.values.currentSequence(workspace);
  return {
    pending,
    products,
    fill,
    criteria,
    targets,
    changes,
    issues,
    fingerprint: planFingerprint(targets, products, issues, snapshot),
    capture: {
      captured_at: at,
      selected_products: products.length + filled,
      excluded_products: products.length + filled - sentProducts.size,
      records: snapshot.length,
      snapshot: JSON.stringify(snapshot),
      roots: Object.fromEntries(
        snapshot.map(row => [row.entity_id, rootByEntity.get(row.entity_id)!])
      ),
      versions: snapshot.map(({ entity_id }) => ({ entity_id, sequence }))
    },
    /** The products that count for sign-off. */
    sent: sentProducts,
    previous_release_id: await db.releases.previousPublished(workspace, code, locale, request.id)
  };
};

/** The values as a file would hold them, so that another name of a link shows too. */
const shownValues = (row: ExportedEntity | undefined) =>
  row === undefined ? null : withLinkValues(row, 'json', '').values;

/** What is shown of a file is its name, which tells it from another; where it is kept is not. */
const fileName = ({ file, ...rest }: { file?: SentFile }) =>
  file === undefined ? rest : { ...rest, file: file.name };

const assetsToShow = (row: ExportedEntity | undefined) =>
  row?.assets?.map(({ renditions, ...asset }) => ({
    ...fileName(asset),
    ...(renditions && { renditions: renditions.map(fileName) })
  }));

/** The row without where its files are kept, which changes when an image is rendered again. */
const comparable = (row: ExportedEntity | undefined) =>
  row?.assets === undefined ? row : { ...row, assets: assetsToShow(row) };

/** The assets of a row besides its values, when they are not those of the other one. */
const shownAssets = (row: ExportedEntity | undefined, other: ExportedEntity | undefined) => {
  const assets = assetsToShow(row);
  return assets === undefined || stableJson(assets) === stableJson(assetsToShow(other))
    ? {}
    : { assets };
};

const shownRow = (row: ExportedEntity | undefined, other: ExportedEntity | undefined) => {
  const values = shownValues(row);
  return values && { ...shownAssets(row, other), ...values };
};

export const comparePublication = (current: ExportedEntity[], previous: ExportedEntity[]) => {
  const before = new Map(previous.map(row => [row.entity_id, row]));
  const after = new Map(current.map(row => [row.entity_id, row]));
  return [...new Set([...before.keys(), ...after.keys()])].sort().flatMap(entity_id => {
    const old = before.get(entity_id);
    const next = after.get(entity_id);
    if (stableJson(comparable(old)) === stableJson(comparable(next))) return [];
    return [
      {
        entity_id,
        kind:
          old === undefined
            ? ('added' as const)
            : next === undefined
              ? ('removed' as const)
              : ('changed' as const),
        before: shownRow(old, next),
        after: shownRow(next, old)
      }
    ];
  });
};
