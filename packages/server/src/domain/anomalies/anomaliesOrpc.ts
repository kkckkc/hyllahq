import {
  anomaliesContract,
  ANOMALY_SCAN_JOB_TYPE,
  type Anomaly
} from '@hyllahq/api-types/anomaliesContract';
import { authorize } from '@hyllahq/api-types/permissions';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, auditSourceOf, tokenIdOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import { inheritedTitles } from '../entities/inheritedTitles';
import { enqueueJob } from '../jobs/enqueueJob';
import {
  groupsByAttribute,
  requireRecordRight,
  valueReachesOf,
  visibleTo
} from '../workspace/recordAccess';
import { anomalyScanPayloadSchema } from './anomalyJob';
import { applyFixes, visibleDetail } from './applyFixes';
import type { ListedAnomalyDb } from './db/anomaliesDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(anomaliesContract).$context<Context>().use(enforceAccess);

/** The findings about values the user may read. */
const readable = async (context: Context, workspace: string, rows: ListedAnomalyDb[]) => {
  const { db } = context;
  const access = context.event.context.access!;
  if (authorize(access, 'data.view')) return rows;
  const entities = await db.entities.getEntities(workspace, [
    ...new Set(rows.map(row => row.entity_id))
  ]);
  const visible = new Set((await visibleTo(db, access, entities)).map(entity => entity.id));
  const seen = rows.filter(row => visible.has(row.entity_id));
  const reaches = await valueReachesOf(
    db,
    access,
    workspace,
    seen.map(row => row.entity_id)
  );
  return seen.filter(row => reaches(row.entity_id)(row.attribute_id, row.locale));
};

const scanRunning = async (db: DatabaseAdapter, runId: string | null | undefined) => {
  if (!runId) return false;
  const run = await db.jobs.getRun(runId);
  return run?.status === 'queued' || run?.status === 'running';
};

/** The findings the user asks to act on, each on a value they may change. */
const writable = async (context: Context, workspace: string, ids: string[], dismissed: boolean) => {
  const { db } = context;
  const rows = await db.anomalies.list(workspace, { dismissed, ids });
  const groups = await groupsByAttribute(db, workspace);
  for (const row of rows) {
    await requireRecordRight(
      db,
      context.event.context.access!,
      workspace,
      row.entity_id,
      'data.edit',
      true,
      {
        locale: row.locale,
        catalog: row.catalog,
        channel: row.channel,
        attributeGroups: groups.get(row.attribute_id) ?? []
      }
    );
  }
  return rows;
};

const router = base.router({
  anomalies: {
    list: base.anomalies.list.handler(async ({ input, context }) => {
      const { db } = context;
      const { workspace, status, kind, entity_type_id, attribute_id, page, page_size } = input;
      await requireWorkspace(db, workspace);
      const access = context.event.context.access!;
      const rows = await readable(
        context,
        workspace,
        await db.anomalies.list(workspace, {
          dismissed: status === 'dismissed',
          ...(kind === undefined ? {} : { kind }),
          ...(entity_type_id === undefined ? {} : { entity_type_id }),
          ...(attribute_id === undefined ? {} : { attribute_id })
        })
      );
      const shown = rows.slice((page - 1) * page_size, page * page_size);
      const titles = await inheritedTitles(
        db,
        access,
        workspace,
        shown.map(row => row.entity_id)
      );
      const whole = authorize(access, 'data.view');
      const config = await db.ai.getConfig(workspace);
      const scan = await db.anomalies.getScan(workspace);
      return {
        total: rows.length,
        scanned_at: scan?.scanned_at?.toISOString() ?? null,
        scanning: await scanRunning(db, scan?.run_id),
        ai: config?.anomaly_check ? { waiting: scan?.ai_waiting ?? 0 } : null,
        items: shown.map(
          (row): Anomaly => ({
            id: row.id,
            kind: row.kind,
            entity_id: row.entity_id,
            entity_type_id: row.entity_type_id,
            title: titles.get(row.entity_id) ?? null,
            attribute_id: row.attribute_id,
            locale: row.locale,
            catalog: row.catalog,
            channel: row.channel,
            currency: row.currency,
            value: row.value,
            related_attribute_id: whole ? row.related_attribute_id : null,
            detail: visibleDetail(access, row),
            detected_at: row.detected_at.toISOString()
          })
        )
      };
    }),

    apply: base.anomalies.apply.handler(async ({ input, context }) => {
      const { db, event } = context;
      const { workspace, ids } = input;
      await requireWorkspace(db, workspace);
      const rows = await writable(context, workspace, ids, false);
      const actor = {
        workspaceId: workspace,
        userId: event.context.user.id,
        token: tokenIdOf(event),
        source: auditSourceOf(event),
        access: event.context.access!
      };
      const groups = await groupsByAttribute(db, workspace);
      return { results: await applyFixes(db, actor, ids, rows, groups) };
    }),

    dismiss: base.anomalies.dismiss.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const rows = await writable(context, input.workspace, input.ids, false);
      const now = new Date();
      await context.db.core.transaction(tx =>
        tx.anomalies.dismiss(
          rows.map(row => ({
            workspace_id: input.workspace,
            anomaly_id: row.id,
            value_hash: row.value_hash,
            entity_id: row.entity_id,
            attribute_id: row.attribute_id,
            dismissed_by: context.event.context.user.id,
            dismissed_at: now
          }))
        )
      );
      return { success: true as const };
    }),

    restore: base.anomalies.restore.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const rows = await writable(context, input.workspace, input.ids, true);
      await context.db.anomalies.restore(
        input.workspace,
        rows.map(row => row.id)
      );
      return { success: true as const };
    }),

    scan: base.anomalies.scan.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      return db.core.transaction(async tx => {
        const scan = await tx.anomalies.getScan(input.workspace);
        if (scan?.run_id && (await scanRunning(tx, scan.run_id))) return { run_id: scan.run_id };
        const run = await enqueueJob(
          tx,
          { type: ANOMALY_SCAN_JOB_TYPE, payloadSchema: anomalyScanPayloadSchema },
          {},
          { workspaceId: input.workspace, createdBy: context.event.context.user.id }
        );
        await tx.anomalies.setScanRun(input.workspace, run.id);
        return { run_id: run.id };
      });
    })
  }
});

export const createAnomaliesHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
