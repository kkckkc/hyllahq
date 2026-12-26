import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { entitySearchFilterSchema } from './entitiesContract';
import { recordFilterInputSchema } from './recordFilter';
import { FORMS_MESSAGE, formsAgree, inNewForm } from './recordFilterConversion';

export const TASK_MAX_PRODUCTS = 500;
export const TASK_MAX_TITLE = 200;
export const TASK_MAX_INSTRUCTIONS = 2000;

const workspace = z.object({ workspace: z.string() });
const task = workspace.extend({ id: z.string() });

const selection = z
  .object({
    entity_type_id: z.string(),
    ids: z.array(z.string()).min(1).max(TASK_MAX_PRODUCTS).optional(),
    record_filter: recordFilterInputSchema.optional(),
    filter: entitySearchFilterSchema.optional().meta({ deprecated: true })
  })
  .refine(
    ({ ids, record_filter, filter }) =>
      [ids, record_filter ?? filter].filter(given => given !== undefined).length === 1,
    { message: 'Give one of ids, record_filter or filter' }
  )
  .refine(formsAgree(), { message: FORMS_MESSAGE })
  .transform(inNewForm);

const assignee = z.object({ kind: z.enum(['user', 'role']), id: z.string().min(1) });
const namedAssignee = assignee.extend({ name: z.string().nullable() });
const assigneeSearch = {
  query: z.string().trim().max(100).default('').describe('Part of the name of a person or role'),
  limit: z.number().int().min(1).max(50).default(20)
};
const person = z.object({ id: z.string(), name: z.string() });
const status = z.enum(['open', 'completed', 'cancelled', 'empty']);
const summary = z.object({
  id: z.string(),
  title: z.string(),
  assignee: namedAssignee,
  creator: person.nullable(),
  status,
  done: z.number().int(),
  total: z.number().int(),
  updated_at: z.string()
});

const detail = summary.extend({
  instructions: z.string(),
  can_manage: z.boolean(),
  can_work: z.boolean(),
  products: z.array(
    z.object({
      id: z.string(),
      entity_type_id: z.string(),
      title: z.string(),
      done_at: z.string().nullable(),
      done_by: person.nullable()
    })
  )
});

export type TaskSelection = z.infer<typeof selection>;
export type TaskSelectionInput = z.input<typeof selection>;
export type TaskAssignee = z.infer<typeof assignee>;
export type TaskAssigneeOption = z.infer<typeof namedAssignee>;
export type TaskStatus = z.infer<typeof status>;
export type TaskSummary = z.infer<typeof summary>;
export type TaskDetail = z.infer<typeof detail>;

const read = access({ capability: 'data.view', session: true });
const edit = access({ capability: 'data.edit', session: true });
const path = '/workspaces/{workspace}/tasks' as const;
const taskPath = '/workspaces/{workspace}/tasks/{id}' as const;

export const tasksContract = {
  tasks: {
    list: oc
      .meta(read)
      .route({ method: 'GET', path })
      .input(
        workspace.extend({
          view: z.enum(['assigned', 'created', 'all']).default('assigned'),
          status: status.default('open'),
          offset: z.coerce.number().int().min(0).default(0),
          limit: z.coerce.number().int().min(1).max(100).default(50)
        })
      )
      .output(z.object({ items: z.array(summary), total: z.number().int() })),
    assignees: oc
      .meta(edit)
      .route({ method: 'POST', path: '/workspaces/{workspace}/tasks/assignees' })
      .input(
        z.union([workspace.extend({ selection, ...assigneeSearch }), task.extend(assigneeSearch)])
      )
      .output(
        z.object({
          items: z.array(namedAssignee),
          total: z.number().int().describe('Products in the selection or the task'),
          has_more: z.boolean().describe('More people and roles match than the limit shows')
        })
      ),
    create: oc
      .meta(edit)
      .route({ method: 'POST', path, successStatus: 201 })
      .input(
        workspace.extend({
          selection,
          title: z.string().trim().min(1).max(TASK_MAX_TITLE),
          instructions: z.string().trim().max(TASK_MAX_INSTRUCTIONS).default(''),
          assignee
        })
      )
      .output(detail),
    get: oc.meta(read).route({ method: 'GET', path: taskPath }).input(task).output(detail),
    update: oc
      .meta(edit)
      .route({ method: 'PATCH', path: taskPath })
      .input(
        z.discriminatedUnion('action', [
          task.extend({ action: z.literal('reassign'), assignee }),
          task.extend({ action: z.literal('cancel') })
        ])
      )
      .output(detail),
    setDone: oc
      .meta(edit)
      .route({ method: 'PUT', path: '/workspaces/{workspace}/tasks/{id}/products/{entityId}' })
      .input(task.extend({ entityId: z.string(), done: z.boolean() }))
      .output(detail)
  }
};
