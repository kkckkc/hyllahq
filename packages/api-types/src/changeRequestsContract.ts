import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import {
  structuralChangeSchema,
  structuralReviewSchema,
  structuralPreviewSchema
} from './structuralChangesContract';
import { scopeSchema, unscoped } from './valuesContract';

export const CHANGE_REQUEST_STATUSES = [
  'draft',
  'pending',
  'approved',
  'rejected',
  'withdrawn'
] as const;
export const changeRequestStatusSchema = z.enum(CHANGE_REQUEST_STATUSES);
export type ChangeRequestStatus = z.infer<typeof changeRequestStatusSchema>;

/** The most changes one request holds. */
export const CHANGE_REQUEST_MAX_ITEMS = 500;

export const changeRequestItemInputSchema = z.object({
  attribute_id: z.string(),
  locale: scopeSchema,
  catalog: scopeSchema.default(unscoped),
  channel: scopeSchema,
  value: z.unknown().describe('The proposed value; null removes the value set by hand')
});

export type ChangeRequestItemInput = z.infer<typeof changeRequestItemInputSchema>;

export const changeRequestItemSchema = changeRequestItemInputSchema.extend({
  attribute: z.object({ id: z.string(), code: z.string(), label: z.string() }),
  base_value: z
    .unknown()
    .describe('The value set by hand when the change was proposed; null when there was none'),
  current_value: z.unknown().describe('The value set by hand now; null when there is none'),
  stale: z.boolean().describe('The value set by hand changed after the change was proposed'),
  error: z.string().nullable().describe('Why the change would be refused now, if it would')
});

export type ChangeRequestItem = z.infer<typeof changeRequestItemSchema>;

const personSchema = z.object({ id: z.string(), name: z.string() });

export const changeRequestSchema = z
  .object({
    id: z.string(),
    entity: z.object({
      id: z.string(),
      entity_type_id: z.string(),
      title: z.string().describe('The first text value of the record; its id when it has none')
    }),
    title: z.string(),
    status: changeRequestStatusSchema.describe(
      'draft: only its author sees it and may edit it; pending: waiting for an approver; ' +
        'approved: applied to the record; rejected: not applied; withdrawn: taken back by its author'
    ),
    author: personSchema.nullable(),
    submitted_at: z.string().nullable(),
    decided_by: personSchema.nullable(),
    decision_token: z.string().nullable().describe('The API token ID used to approve the request'),
    decided_at: z.string().nullable(),
    decision_comment: z.string().nullable(),
    created_at: z.string(),
    updated_at: z.string(),
    items: z.array(changeRequestItemSchema).optional().describe('Left out of lists'),
    structural: structuralReviewSchema.optional(),
    may_approve: z.boolean().optional()
  })
  .describe('Proposed changes to a record, held until they are approved');

export type ChangeRequest = z.infer<typeof changeRequestSchema>;

const workspaceParam = z.object({ workspace: z.string() });
const requestParam = workspaceParam.extend({ id: z.string() });

const titleSchema = z.string().trim().min(1).max(200);
const itemsSchema = z.array(changeRequestItemInputSchema).max(CHANGE_REQUEST_MAX_ITEMS);
const structuralSchema = z.array(structuralChangeSchema).max(CHANGE_REQUEST_MAX_ITEMS);
const commentSchema = z.string().trim().max(2000);

/**
 * Changes to values that go live only when someone with the right to approve accepts them.
 * Drafts are private to their author; a submitted request is visible to everyone who can read
 * the record.
 */
export const changeRequestsContract = {
  changeRequests: {
    preview: oc
      .meta(access({ capability: 'data.edit', proposes: true }))
      .route({ method: 'POST', path: '/workspaces/{workspace}/entities/{entity_id}/edit-preview' })
      .input(workspaceParam.extend({ entity_id: z.string(), structural_changes: structuralSchema }))
      .output(structuralPreviewSchema),
    apply: oc
      .meta(access({ capability: 'data.edit' }))
      .route({ method: 'POST', path: '/workspaces/{workspace}/entities/{entity_id}/edits' })
      .input(
        workspaceParam.extend({
          entity_id: z.string(),
          items: itemsSchema.default([]),
          structural_changes: structuralSchema,
          expected_structure: z.string().optional()
        })
      )
      .output(z.object({ ok: z.boolean() })),
    list: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/change-requests',
        description:
          'Change requests on records the caller can read, most recently changed first. ' +
          "Other people's drafts are never listed"
      })
      .input(
        workspaceParam.extend({
          status: changeRequestStatusSchema.optional(),
          entity_id: z.string().optional(),
          mine: z
            .enum(['true', 'false'])
            .default('false')
            .transform(value => value === 'true')
            .describe('Only those the caller wrote'),
          awaiting_me: z
            .enum(['true', 'false'])
            .default('false')
            .transform(value => value === 'true')
            .describe('Only pending ones the caller may approve'),
          limit: z.coerce.number().int().min(1).max(100).default(50),
          offset: z.coerce.number().int().min(0).default(0)
        })
      )
      .output(z.object({ items: z.array(changeRequestSchema), total: z.number().int() })),
    count: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/change-requests/count',
        description:
          'How many pending requests the caller may approve, and how many drafts are theirs'
      })
      .input(workspaceParam)
      .output(z.object({ awaiting_me: z.number().int(), drafts: z.number().int() })),
    get: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/change-requests/{id}',
        description: 'A request with its items, the current value of each and whether it is stale'
      })
      .input(requestParam)
      .output(changeRequestSchema),
    create: oc
      .meta(access({ capability: 'data.edit', proposes: true }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/change-requests',
        successStatus: 201,
        description:
          'Proposes changes for a record without changing it. They are checked as for a ' +
          'real save and a change that would be refused is rejected. With `submit` the request ' +
          'goes to the approvers at once, otherwise it stays a draft'
      })
      .input(
        workspaceParam.extend({
          entity_id: z.string(),
          title: titleSchema,
          items: itemsSchema.default([]),
          structural_changes: structuralSchema.optional(),
          expected_structure: z.string().optional(),
          submit: z.boolean().default(false)
        })
      )
      .output(changeRequestSchema),
    update: oc
      .meta(access({ capability: 'data.edit', proposes: true }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/change-requests/{id}',
        description:
          'Changes the title, values or structural operations of a draft; only its author may, with edit ' +
          'access to every change it holds and every replacement'
      })
      .input(
        requestParam.extend({
          title: titleSchema.optional(),
          items: itemsSchema.optional(),
          structural_changes: structuralSchema.optional(),
          expected_structure: z.string().optional()
        })
      )
      .output(changeRequestSchema),
    submit: oc
      .meta(access({ capability: 'data.edit', proposes: true }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/change-requests/{id}/submit',
        description: 'Sends a draft to the approvers, who are told'
      })
      .input(requestParam)
      .output(changeRequestSchema),
    withdraw: oc
      .meta(access({ capability: 'data.edit', proposes: true }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/change-requests/{id}/withdraw',
        description:
          'Takes back a draft or pending request; only its author may, with edit access to every ' +
          'value it holds'
      })
      .input(requestParam)
      .output(changeRequestSchema),
    reopen: oc
      .meta(access({ capability: 'data.edit', proposes: true }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/change-requests/{id}/reopen',
        description:
          'Turns a rejected or withdrawn request back into a draft; only its author may, with ' +
          'edit access to every value it holds'
      })
      .input(requestParam)
      .output(changeRequestSchema),
    approve: oc
      .meta(access({ capability: 'data.approve' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/change-requests/{id}/approve',
        description:
          'Applies a pending request as one version of the record, by the author, and tells ' +
          'the author. Refused with 409 when a value set by hand changed since it was proposed, ' +
          'unless `overwrite_stale` is set. Stale structural changes always require resubmission; refused with 400, applying nothing, when a value ' +
          'would be refused now'
      })
      .input(
        requestParam.extend({
          comment: commentSchema.optional(),
          overwrite_stale: z.boolean().default(false)
        })
      )
      .output(changeRequestSchema),
    reject: oc
      .meta(access({ capability: 'data.approve' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/change-requests/{id}/reject',
        description: 'Turns down a pending request with a comment, and tells the author'
      })
      .input(requestParam.extend({ comment: commentSchema.min(1) }))
      .output(changeRequestSchema)
  }
};
