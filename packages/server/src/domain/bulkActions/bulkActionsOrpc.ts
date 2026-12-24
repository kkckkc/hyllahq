import type { ValueScope } from '../values/valueScope';
import { english } from '../../i18n/translator';
import { type BulkLabelAction, bulkLabelSchema, bulkLabelText, runLabel } from './bulkLabel';
import {
  BULK_ACTION_PREVIEW_RECORDS,
  BULK_UNDO_JOB_TYPE,
  type BulkAction,
  type BulkSampleRow,
  type BulkSkipReason,
  type BulkSkipRow,
  bulkActionsContract
} from '@hyllahq/api-types/bulkActionsContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, tokenIdOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import { parseAttributeValue } from '../attributes/attributeValues';
import type { AttributeDefinition } from '../attributes/attributeValues';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import type { ChangeCursor } from '../history/db/historyDatabase';
import { parseValueTargetKey } from '../history/historyService';
import type { JobRunDb } from '../jobs/db/jobsDatabase';
import { enqueueJob } from '../jobs/enqueueJob';
import { reachAtStart } from '../transfers/runAuthority';
import { describeRun, requireRunAuthority } from '../transfers/transfersOrpc';
import { valueReachesOf } from '../workspace/recordAccess';
import { createBulkApplyJob } from './bulkApplyJob';
import { createBulkUndoJob } from './bulkUndoJob';
import { changing, createPlanner, SKIP_MESSAGES } from './planRecord';
import { recordNames } from './runRecords';
import { resolveSelection } from './selection';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(bulkActionsContract).$context<Context>().use(enforceAccess);

/** How many changes and skips a preview shows. */
const SAMPLES = 10;

/** The parts of the undo's name, when the action kept its own. */
const undoParts = (run: JobRunDb) => {
  const parts = bulkLabelSchema.safeParse(run.payload['labelParts']).data;
  return parts ? { labelParts: { ...parts, undo: true } } : {};
};

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

const requireAttribute = async (db: DatabaseAdapter, workspace: string, id: string) => {
  const attribute = await db.attributes.getAttribute(workspace, id);
  if (attribute === null || attribute.archived) throw badRequest(`Attribute ${id} not found`);
  return attribute;
};

const requireScope = async (
  db: DatabaseAdapter,
  workspace: string,
  attribute: AttributeDb,
  { locale, catalog, channel }: ValueScope
) => {
  if (attribute.localizable) {
    if (locale === '*' || (await db.locales.getLocale(workspace, locale)) === null) {
      throw badRequest(`Choose a locale for attribute '${attribute.code}'`);
    }
  } else if (locale !== '*') {
    throw badRequest(`Attribute '${attribute.code}' does not vary by locale`);
  }
  if (attribute.scopable) {
    if (channel !== '*' && (await db.locales.getChannel(workspace, channel)) === null) {
      throw badRequest(`Channel '${channel}' not found`);
    }
    if (catalog !== '*' && (await db.catalogs.getCatalog(workspace, catalog)) === null) {
      throw badRequest(`Catalog '${catalog}' not found`);
    }
    if (catalog !== '*' && channel !== '*')
      throw badRequest('Choose a catalog or a channel, not both');
  } else if (catalog !== '*' || channel !== '*') {
    throw badRequest(`Attribute '${attribute.code}' does not vary by channel and catalog`);
  }
};

/** Refuses an action that could not change anything on any record; returns what to call it. */
const checkAction = async (
  db: DatabaseAdapter,
  workspace: string,
  action: BulkAction
): Promise<BulkLabelAction> => {
  if (action.type === 'find_replace') {
    for (const id of action.attribute_ids) {
      const attribute = await requireAttribute(db, workspace, id);
      if (attribute.type !== 'text' && attribute.type !== 'rich_text') {
        throw badRequest(`Attribute '${attribute.code}' does not hold text`);
      }
    }
    return { type: 'replace', find: action.find, replace: action.replace };
  }
  const attribute = await requireAttribute(db, workspace, action.attribute_id);
  await requireScope(db, workspace, attribute, action);
  if (action.value === null || action.value === undefined || action.value === '') {
    throw badRequest('Give a value');
  }
  try {
    const warnOnly = (attribute.config as { severity?: string }).severity === 'warning';
    parseAttributeValue(
      { type: attribute.type, config: attribute.config } as AttributeDefinition,
      action.value,
      warnOnly ? { warnings: [] } : {}
    );
  } catch (error) {
    if (error instanceof AttributeValueError) throw badRequest(error.message);
    throw error;
  }
  return { type: action.type, attribute: attribute.label };
};

/** What the action would do to the first selected records, by rehearsing every write. */
const preview = async (
  context: Context,
  workspace: string,
  action: BulkAction,
  selected: string[]
) => {
  const { db } = context;
  const { user, access } = context.event.context;
  const writer = { workspaceId: workspace, actor: user.id, token: tokenIdOf(context.event) };
  const planner = await createPlanner(db, access!, workspace, action);

  const skipped: Partial<Record<BulkSkipReason, number>> = {};
  const samples: Omit<BulkSampleRow, 'title'>[] = [];
  const skipSamples: Omit<BulkSkipRow, 'title'>[] = [];
  let records = 0;
  let values = 0;
  let proposedRecords = 0;
  let proposedValues = 0;
  let failed = 0;
  let examined = 0;
  let looked = 0;

  const skip = (
    entityId: string,
    attributeId: string | null,
    reason: BulkSkipReason | 'invalid',
    message: string
  ) => {
    if (reason !== 'invalid') skipped[reason] = (skipped[reason] ?? 0) + 1;
    if (skipSamples.length < SAMPLES) {
      skipSamples.push({ entity_id: entityId, attribute_id: attributeId, reason, message });
    }
  };

  for (const id of selected) {
    if (looked >= BULK_ACTION_PREVIEW_RECORDS) break;
    examined++;
    for (const plan of await planner.plan(id)) {
      looked++;
      for (const entry of plan.skips) {
        skip(plan.entityId, entry.attributeId, entry.reason, SKIP_MESSAGES[entry.reason]);
      }
      const planned = [
        ...plan.writes.map(write => ({ write, proposed: false })),
        ...plan.proposals.map(write => ({ write, proposed: true }))
      ];
      if (planned.length === 0) continue;
      try {
        const written = await changing(db, writer, plan.entityId, plan.writes);
        const wanted = await changing(db, writer, plan.entityId, plan.proposals);
        if (written.length + wanted.length > 0) records++;
        if (wanted.length > 0) proposedRecords++;
        values += written.length;
        proposedValues += wanted.length;
        for (const { write, proposed } of planned) {
          if (!(proposed ? wanted : written).includes(write)) {
            skip(plan.entityId, write.attribute_id, 'unchanged', SKIP_MESSAGES.unchanged);
          } else if (samples.length < SAMPLES) {
            samples.push({
              entity_id: plan.entityId,
              attribute_id: write.attribute_id,
              locale: write.locale,
              catalog: write.catalog,
              channel: write.channel,
              before: write.before,
              after: write.value ?? null,
              proposed
            });
          }
        }
      } catch (error) {
        if (!(error instanceof ORPCError)) throw error;
        failed++;
        skip(plan.entityId, planned[0]!.write.attribute_id, 'invalid', error.message);
      }
    }
  }

  const nameOf = await recordNames(
    db,
    access!,
    workspace,
    [...samples, ...skipSamples].map(row => row.entity_id)
  );
  const named = <T extends { entity_id: string }>(row: T) => ({
    ...row,
    title: nameOf(row.entity_id)
  });
  return {
    selected: selected.length,
    examined,
    records,
    values,
    proposed_records: proposedRecords,
    proposed_values: proposedValues,
    failed,
    skipped,
    samples: samples.map(named),
    skip_samples: skipSamples.map(named)
  };
};

const parseCursor = (cursor: string | undefined): ChangeCursor | null => {
  if (cursor === undefined) return null;
  const [sequence, ordinal] = cursor.split(':').map(Number);
  if (!Number.isInteger(sequence) || !Number.isInteger(ordinal)) {
    throw badRequest('Invalid cursor');
  }
  return { sequence: sequence!, ordinal: ordinal! };
};

export const createBulkActionsRouter = (db: DatabaseAdapter) => {
  const applyJob = createBulkApplyJob(db);
  const undoJob = createBulkUndoJob(db);
  const actions = base.bulkActions;

  return base.router({
    bulkActions: {
      preview: actions.preview.handler(async ({ input, context }) => {
        await requireWorkspace(context.db, input.workspace);
        await checkAction(context.db, input.workspace, input.action);
        const selected = await resolveSelection(
          context.db,
          context.event.context.access!,
          input.workspace,
          input.selection
        );
        return preview(context, input.workspace, input.action, selected);
      }),

      start: actions.start.handler(async ({ input, context }) => {
        const { workspace, action } = input;
        await requireWorkspace(context.db, workspace);
        const what = await checkAction(context.db, workspace, action);
        const access = context.event.context.access!;
        const ids = await resolveSelection(context.db, access, workspace, input.selection);
        const run = await enqueueJob(
          context.db,
          applyJob,
          {
            ids,
            action,
            label: bulkLabelText({ action: what, records: ids.length }, english),
            labelParts: { action: what, records: ids.length },
            reach: reachAtStart(access, 'bulk'),
            token_grant: null,
            token_id: tokenIdOf(context.event)
          },
          { workspaceId: workspace, createdBy: context.event.context.user.id }
        );
        return describeRun(context, run);
      }),

      changes: actions.changes.handler(async ({ input, context }) => {
        const run = await requireBulkRun(context, input.workspace, input.id, 'read');
        const rows = await context.db.history.listValueChangesByJob(
          input.workspace,
          run.id,
          parseCursor(input.after),
          input.limit + 1
        );
        const page = rows.slice(0, input.limit);
        const ids = [...new Set(page.map(row => row.entity_id))];
        const access = context.event.context.access!;
        const reaches = await valueReachesOf(context.db, access, input.workspace, ids);
        const nameOf = await recordNames(context.db, access, input.workspace, ids);
        const items = page.flatMap(row => {
          const { attributeId, locale, catalog, channel } = parseValueTargetKey(row.target_key);
          // The record may since have moved out of the caller's reach
          if (!reaches(row.entity_id)(attributeId, locale)) return [];
          const heldValue = (state: unknown) => (state as { value: unknown } | null)?.value ?? null;
          return [
            {
              entity_id: row.entity_id,
              title: nameOf(row.entity_id),
              attribute_id: attributeId,
              locale: locale || '*',
              catalog: catalog || '*',
              channel: channel || '*',
              before: heldValue(row.old_value),
              after: heldValue(row.new_value)
            }
          ];
        });
        const last = page.at(-1);
        return {
          items,
          next: rows.length > input.limit && last ? `${last.sequence}:${last.ordinal}` : null
        };
      }),

      undo: actions.undo.handler(async ({ input, context }) => {
        const run = await requireBulkRun(context, input.workspace, input.id, 'control');
        if (run.job_type === BULK_UNDO_JOB_TYPE) throw badRequest('An undo cannot be undone');
        const user = context.event.context.user.id;
        const undo = await context.db.core.transaction(async tx => {
          const current = await tx.jobs.getRunForUpdate(run.id);
          if (current === null || current.status === 'queued' || current.status === 'running') {
            throw new ORPCError('CONFLICT', { message: 'The action is still running' });
          }
          const dedupeKey = `undo:${current.id}`;
          if ((await tx.jobs.getRunByDedupeKey(BULK_UNDO_JOB_TYPE, dedupeKey)) !== null) {
            throw new ORPCError('CONFLICT', { message: 'The action is already being undone' });
          }
          return enqueueJob(
            tx,
            undoJob,
            {
              of: current.id,
              label: english.t('job.undo', { label: runLabel(current, english) }),
              ...undoParts(current),
              reach: reachAtStart(context.event.context.access!, 'bulk'),
              token_grant: null,
              token_id: tokenIdOf(context.event)
            },
            { workspaceId: input.workspace, createdBy: user, dedupeKey }
          );
        });
        return describeRun(context, undo);
      })
    }
  });
};

/** A run of a bulk action or of an undo, which the caller may look into or control. */
const requireBulkRun = async (
  context: Context,
  workspace: string,
  id: string,
  to: 'read' | 'control'
): Promise<JobRunDb> => {
  const run = await requireRunAuthority(context, workspace, id, to);
  if (!run.job_type.startsWith('bulk.')) {
    throw new ORPCError('NOT_FOUND', { message: 'Run not found' });
  }
  return run;
};

export const createBulkActionsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(createBulkActionsRouter(db), event => ({
    db,
    event: event as AuthenticatedEvent
  }));
