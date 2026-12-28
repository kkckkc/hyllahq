import { randomUUID } from 'node:crypto';
import {
  type RecurringDefinition,
  recurringContract,
  type RecurringRecurrence,
  type RecurringSubject
} from '@hyllahq/api-types/recurringContract';
import { inBothForms } from '@hyllahq/api-types/recordFilterConversion';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { recordAudit, snapshot } from '../audit/auditService';
import { releaseProblem } from '../deliveries/deliveryFollows';
import { setScheduleEnabled, triggerSchedule } from '../jobs/scheduling';
import { followedView } from '../releases/releaseCriteria';
import { requireCriteria } from '../releases/requireCriteria';
import { requirePublisher } from '../workspacePublications/publicationAccess';
import type { RecurringDefinitionDb, RecurringSubjectDb } from './db/recurringDatabase';
import { toRecurringRun } from './recurringRun';
import {
  deleteRecurringSchedule,
  recurringSchedule,
  saveRecurringSchedule
} from './recurringSchedule';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };
const base = implement(recurringContract).$context<Context>().use(enforceAccess);

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

const criteriaOf = async (
  db: DatabaseAdapter,
  row: RecurringDefinitionDb
): Promise<RecurringDefinition['criteria']> => {
  if (row.selection === null || row.selection.ids !== undefined) return null;
  const view = await followedView(db, {
    workspace_id: row.workspace_id,
    created_by: row.owner_id,
    selection: row.selection
  });
  const record_filter = view?.record_filter ?? row.selection.record_filter;
  return {
    ...(record_filter === undefined
      ? { record_filter: null, filter: null }
      : inBothForms({ record_filter })),
    view: view?.name ?? null
  };
};

const toApi = async (
  db: DatabaseAdapter,
  row: RecurringDefinitionDb
): Promise<RecurringDefinition> => {
  const schedule = await recurringSchedule(db, row.id);
  const owner = await db.auth.getUser(row.owner_id);
  const { items } = await db.recurring.listRuns(row.id, 1, 0);
  return {
    id: row.id,
    subject:
      row.publication_id === null
        ? {
            kind: 'release',
            channel: row.channel_code,
            name: row.name,
            locale: row.locale,
            selection: inBothForms({ ...row.selection, ready: row.selection.ready ?? false }),
            targets: row.targets
          }
        : { kind: 'publication', publication_id: row.publication_id },
    criteria: await criteriaOf(db, row),
    recurrence: schedule.recurrence as RecurringRecurrence,
    run_unchanged: row.run_unchanged,
    owner: { id: row.owner_id, name: owner?.display_name ?? owner?.username ?? row.owner_id },
    paused: !schedule.enabled,
    pause_reason: schedule.enabled ? null : row.pause_reason,
    running: (await db.jobs.getActiveScheduleRun(schedule.id)) !== null,
    next_run_at: schedule.enabled ? schedule.next_occurrence_at.toISOString() : null,
    latest_run: items[0] === undefined ? null : await toRecurringRun(db, row, items[0])
  };
};

/** What to save for the subject, which the caller has to be able to publish as it is. */
const subjectFrom = async (
  { db, event }: Context,
  workspace: string,
  subject: RecurringSubject
): Promise<RecurringSubjectDb> => {
  if (subject.kind === 'publication') {
    const row = await db.workspacePublications.getPublication(subject.publication_id);
    const publication = found(
      row?.workspace_id === workspace ? row : null,
      'Publication not found'
    );
    if (publication.selections.length === 0) throw badRequest('Choose what to publish first');
    return {
      publication_id: publication.id,
      channel_code: null,
      name: null,
      locale: null,
      selection: null,
      targets: null
    };
  }
  const { channel, name, locale, targets } = subject;
  // What is not ready is held back by the delivery plan
  const selection = { ...subject.selection, ready: false };
  found(
    await db.entities.getEntityType(workspace, selection.entity_type_id),
    'Entity type not found'
  );
  await requireCriteria(db, event, { workspace, channel, locale, selection });
  for (const id of targets) {
    const target = found(
      await db.deliveries.getTarget(workspace, channel, id),
      'Delivery target not found'
    );
    const problem = releaseProblem(target);
    if (problem !== null) throw badRequest(problem);
    if (target.locale !== locale) {
      throw badRequest(`${target.name} cannot be sent releases in this locale`);
    }
  }
  return { publication_id: null, channel_code: channel, name, locale, selection, targets };
};

const load = async (
  db: DatabaseAdapter,
  { workspace, id }: { workspace: string; id: string },
  lock = false
) => {
  const row = await (lock
    ? db.recurring.getDefinitionForUpdate(id)
    : db.recurring.getDefinition(id));
  return found(row?.workspace_id === workspace ? row : null, 'Recurring definition not found');
};

const audit = async (
  tx: DatabaseAdapter,
  event: AuthenticatedEvent,
  action: 'create' | 'update' | 'delete',
  before: Record<string, unknown> | undefined,
  after: Record<string, unknown> | undefined,
  row: RecurringDefinitionDb
) => {
  const label =
    row.name ??
    (await tx.workspacePublications.getPublication(row.publication_id ?? ''))?.name ??
    row.id;
  await recordAudit(tx, auditContextOf(event, row.workspace_id), [
    { kind: 'recurring_definition', targetId: row.id, label, action, old: before, new: after }
  ]);
};

const audited = async (tx: DatabaseAdapter, row: RecurringDefinitionDb) => {
  const { recurrence, enabled } = await recurringSchedule(tx, row.id);
  return snapshot(row, { recurrence, paused: !enabled });
};

/** Changes a definition and its schedule, which the audit log records. */
const change = (
  { db, event }: Context,
  input: { workspace: string; id: string },
  apply: (tx: DatabaseAdapter, row: RecurringDefinitionDb) => Promise<RecurringDefinitionDb>
) => {
  requirePublisher(event.context.access!);
  return db.core.transaction(async tx => {
    const row = await load(tx, input, true);
    const before = await audited(tx, row);
    const updated = { ...(await apply(tx, row)), updated_at: new Date() };
    await tx.recurring.updateDefinition(updated);
    await audit(tx, event, 'update', before, await audited(tx, updated), updated);
    return toApi(tx, updated);
  });
};

const router = base.router({
  recurring: {
    list: base.recurring.list.handler(async ({ input, context: { db, event } }) => {
      await requireWorkspace(db, input.workspace);
      requirePublisher(event.context.access!);
      const rows = await db.recurring.listDefinitions(input.workspace, {
        channel: input.channel,
        publicationId: input.publication_id
      });
      return Promise.all(rows.map(row => toApi(db, row)));
    }),

    create: base.recurring.create.handler(async ({ input, context }) => {
      const { db, event } = context;
      const { workspace, subject, recurrence, run_unchanged } = input;
      await requireWorkspace(db, workspace);
      requirePublisher(event.context.access!);
      const now = new Date();
      const row: RecurringDefinitionDb = {
        ...(await subjectFrom(context, workspace, subject)),
        id: randomUUID(),
        workspace_id: workspace,
        run_unchanged,
        owner_id: event.context.user.id,
        pause_reason: null,
        created_at: now,
        updated_at: now
      };
      try {
        return await db.core.transaction(async tx => {
          await tx.recurring.createDefinition(row);
          await saveRecurringSchedule(tx, row.id, recurrence);
          await audit(tx, event, 'create', undefined, await audited(tx, row), row);
          return toApi(tx, row);
        });
      } catch (error) {
        if (error instanceof DatabaseError && error.code === 'unique') {
          throw new ORPCError('CONFLICT', { message: 'The publication has a schedule already' });
        }
        throw error;
      }
    }),

    update: base.recurring.update.handler(async ({ input, context }) => {
      requirePublisher(context.event.context.access!);
      const subject = await subjectFrom(context, input.workspace, input.subject);
      return change(context, input, async (tx, row) => {
        if (
          row.channel_code !== subject.channel_code ||
          row.publication_id !== subject.publication_id
        ) {
          throw badRequest('What it is for cannot be changed; make another one');
        }
        await saveRecurringSchedule(tx, row.id, input.recurrence);
        // Runs act as whoever decided what they do
        return {
          ...row,
          ...subject,
          run_unchanged: input.run_unchanged,
          owner_id: context.event.context.user.id
        };
      });
    }),

    delete: base.recurring.delete.handler(async ({ input, context: { db, event } }) => {
      requirePublisher(event.context.access!);
      await db.core.transaction(async tx => {
        const row = await load(tx, input, true);
        await audit(tx, event, 'delete', await audited(tx, row), undefined, row);
        await deleteRecurringSchedule(tx, row.id);
        await tx.recurring.deleteDefinition(row.id);
      });
      return { ok: true };
    }),

    pause: base.recurring.pause.handler(({ input, context }) =>
      change(context, input, async (tx, row) => {
        const schedule = await recurringSchedule(tx, row.id);
        await setScheduleEnabled(tx, schedule.id, false);
        return schedule.enabled ? { ...row, pause_reason: null } : row;
      })
    ),

    resume: base.recurring.resume.handler(({ input, context }) =>
      change(context, input, async (tx, row) => {
        const schedule = await recurringSchedule(tx, row.id);
        if (schedule.enabled) return row;
        await setScheduleEnabled(tx, schedule.id, true);
        return {
          ...row,
          pause_reason: null,
          owner_id:
            row.pause_reason === 'owner_access' ? context.event.context.user.id : row.owner_id
        };
      })
    ),

    run: base.recurring.run.handler(async ({ input, context: { db, event } }) => {
      requirePublisher(event.context.access!);
      const row = await load(db, input);
      await triggerSchedule(db, (await recurringSchedule(db, row.id)).id);
      return toApi(db, row);
    }),

    runs: base.recurring.runs.handler(async ({ input, context: { db, event } }) => {
      requirePublisher(event.context.access!);
      const row = await load(db, input);
      const { items, total } = await db.recurring.listRuns(row.id, input.limit, input.offset);
      return { items: await Promise.all(items.map(run => toRecurringRun(db, row, run))), total };
    })
  }
});

export const createRecurringHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
