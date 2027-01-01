import { authorize } from '@hyllahq/api-types/permissions';
import { setImmediate } from 'node:timers/promises';
import { RELEASE_JOB_TYPE } from '@hyllahq/api-types/releasesContract';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';
import { MODEL_READS, withCachedReads } from '../../db/cachedReads';
import type { DatabaseAdapter } from '../../db/database';
import { loadCompletenessContext } from '../completeness/completenessService';
import { channelScope } from '../channels/channelScope';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import type { JobDefinition } from '../jobs/jobDefinition';
import { CancelledJobError, PermanentJobError } from '../jobs/jobRetry';
import { readinessOf } from '../readiness/readinessService';
import {
  type ExportedEntity,
  exportEntityContent,
  exportExtras,
  isExportedAt,
  loadExportShaping,
  withFrozen
} from '../variants/flattenExport';
import type { ReleaseCapture, ReleaseRequest } from './db/releasesDatabase';
import { captureAccess } from './releaseAccess';
import { resolveCriteria } from './releaseCriteria';

export const releaseJobType = {
  type: RELEASE_JOB_TYPE,
  payloadSchema: z.object({ release_id: z.string() })
};

export const releaseLocaleMatches = (codes: readonly string[], locale: string) =>
  locale === '' || codes.includes(locale);

export const lineageOf = (entity: EntityDb, byId: ReadonlyMap<string, EntityDb>) => {
  let root = entity;
  let active = root.status === 'active';
  let depth = 0;
  while (root.parent_id !== null) {
    root = byId.get(root.parent_id)!;
    active &&= root.status === 'active';
    depth++;
  }
  return { root: root.id, active, depth };
};

const capture = async (
  tx: DatabaseAdapter,
  request: ReleaseRequest,
  signal: AbortSignal
): Promise<ReleaseCapture> => {
  const at = new Date();
  const db = withCachedReads(tx, MODEL_READS);
  const access = await captureAccess(db, request, at);
  const { workspace_id: workspace, channel_code, locale, selection } = request;
  const channel = await db.locales.getChannel(workspace, channel_code);
  if (!channel || !releaseLocaleMatches(channel.locale_codes, locale)) {
    throw new PermanentJobError('The channel or its release locale is gone');
  }

  const resolved =
    selection.ids === undefined ? await resolveCriteria(db, access, request, channel) : null;
  const roots = resolved?.products ?? [...new Set(selection.ids)];
  const entities = await db.entities.listEntities(workspace, {
    entity_type_id: selection.entity_type_id,
    root_ids: roots
  });
  const byId = new Map(entities.map(entity => [entity.id, entity]));
  const memberships = Map.groupBy(
    await db.catalogs.listEffectiveForEntities(
      workspace,
      entities.map(entity => entity.id)
    ),
    row => row.entity_id
  );
  const leftOutBy = await channelScope(
    db,
    channel,
    entities.map(entity => entity.id)
  );
  const eligible = (entity: EntityDb) => {
    const catalogs = (memberships.get(entity.id) ?? []).map(row => row.catalog_code);
    return leftOutBy(entity.id, catalogs) === null && authorize(access, 'data.view', { catalogs });
  };
  const parents = new Set(entities.map(entity => entity.parent_id));
  const shaping = await loadExportShaping(db, channel, locale);
  const candidates = entities.flatMap(entity => {
    const { root, depth, active } = lineageOf(entity, byId);
    return eligible(entity) &&
      active &&
      isExportedAt(depth, channel.syndication_level ?? 0, parents.has(entity.id))
      ? [{ entity, root, depth }]
      : [];
  });
  const byRoot = Map.groupBy(candidates, ({ root }) => root);
  const blocked = new Set<string>();
  if (resolved?.ready) {
    const context = await loadCompletenessContext(db, workspace);
    for (const [index, [root, group]] of [...byRoot].entries()) {
      if (index % 25 === 0) await setImmediate();
      signal.throwIfAborted();
      const [readiness] = await readinessOf(db, workspace, root, access, {
        channel: channel_code,
        locale,
        exported: group.map(({ entity }) => entity.id),
        context,
        taxonomy: shaping.taxonomy
      });
      if (readiness?.status === 'blocked') blocked.add(root);
    }
  }
  const included = new Set<string>();
  const exported: ExportedEntity[] = [];
  const rootsByEntity = new Map<string, string>();
  for (const [index, { entity, root, depth }] of candidates.entries()) {
    // Let SQLite's worker service its heartbeats during an otherwise synchronous series of reads.
    if (index % 100 === 0) await setImmediate();
    signal.throwIfAborted();
    if (blocked.has(root)) continue;
    const extras = await exportExtras(db, shaping, entity.id, root);
    if (extras.missing_category || extras.failed_checks) continue;
    exported.push({
      entity_id: entity.id,
      level: depth,
      ...(await exportEntityContent(db, shaping, entity.id, 'all')),
      ...extras
    });
    included.add(root);
    rootsByEntity.set(entity.id, root);
  }
  if (exported.length === 0) {
    throw new PermanentJobError(
      byRoot.size > 0
        ? 'No matching records are ready for this channel and locale'
        : 'The selection has no active records that this channel exports'
    );
  }
  const sequence = await db.values.currentSequence(workspace);
  return {
    captured_at: at,
    selected_products: roots.length,
    excluded_products: roots.length - included.size,
    records: exported.length,
    snapshot: JSON.stringify(await withFrozen(db, shaping, exported)),
    roots: Object.fromEntries(rootsByEntity),
    versions: exported.map(({ entity_id }) => ({ entity_id, sequence })),
    ...(resolved === null
      ? {}
      : {
          criteria: {
            ...resolved.criteria,
            matched: roots.length,
            ineligible: roots.length - byRoot.size,
            // Those held back for want of a category too, whether or not readiness was asked for
            not_ready: byRoot.size - included.size
          }
        })
  };
};

export const createReleaseJob = (
  db: DatabaseAdapter
): JobDefinition<z.infer<typeof releaseJobType.payloadSchema>> => ({
  ...releaseJobType,
  handler: async context => {
    const {
      workspaceId,
      runId,
      signal,
      payload: { release_id: id }
    } = context;
    if (workspaceId === null) throw new PermanentJobError('The release has no workspace');
    const request = await db.releases.getRequest(workspaceId, id);
    if (request?.job_run_id !== runId) throw new PermanentJobError('The release is gone');
    if (context.checkpoint === id) return null;

    const captured = await db.core
      .readSnapshot(tx => capture(tx, request, signal))
      .catch(error => {
        if (error instanceof ORPCError) throw new PermanentJobError(error.message);
        throw error;
      });
    await context.commitChunk(async tx => {
      if ((await tx.jobs.getRunForUpdate(runId))?.cancel_requested_at != null) {
        throw new CancelledJobError();
      }
      signal.throwIfAborted();
      await captureAccess(tx, request, new Date());
      if (!(await tx.releases.complete(workspaceId, id, runId, captured))) {
        throw new PermanentJobError('The release could not be completed');
      }
      return { checkpoint: id, done: captured.records, total: captured.records };
    });
    return { records: captured.records };
  }
});
