import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { inviteEmailSchema } from './invitesContract';

const workspaceParam = z.object({ workspace: z.string() });
const supplierParam = workspaceParam.extend({ supplier_id: z.string() });
const requestParam = supplierParam.extend({ request_id: z.string() });

/** The most records a supplier or a data request holds. */
export const SUPPLIER_MAX_PRODUCTS = 5000;

export const supplierCodeSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,38}[a-z0-9]$/, 'Lower case letters, digits, - and _')
  .describe('Names the source of what the supplier sends: `supplier:<code>`');

export const supplierSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  source: z.string().describe('The source of what the supplier sends'),
  product_count: z.number().int(),
  user_count: z.number().int(),
  created_at: z.string()
});
export type Supplier = z.infer<typeof supplierSchema>;

export const supplierPersonSchema = z.object({
  id: z.string(),
  display_name: z.string(),
  email: z.string().nullable()
});

export const supplierInviteSchema = z.object({
  id: z.string(),
  email: z.string(),
  status: z.enum(['pending', 'declined', 'expired']),
  expires_at: z.string()
});

export const supplierProductSchema = z.object({
  id: z.string(),
  title: z.string().describe('The first text value of the record; its id when it has none')
});

export const dataRequestStatusSchema = z.enum(['open', 'closed']);

export const dataRequestSchema = z.object({
  id: z.string(),
  supplier_id: z.string(),
  name: z.string(),
  instructions: z.string(),
  due_date: z.string().nullable().describe('YYYY-MM-DD'),
  attribute_ids: z.array(z.string()),
  locales: z.array(z.string()),
  status: dataRequestStatusSchema,
  product_count: z.number().int(),
  sent_count: z.number().int().describe('Records the supplier has sent values for'),
  approved_count: z.number().int(),
  rejected_count: z.number().int(),
  created_at: z.string()
});
export type DataRequest = z.infer<typeof dataRequestSchema>;

export const createDataRequestSchema = z.object({
  name: z.string().trim().min(1).max(200),
  instructions: z.string().max(5000).default(''),
  due_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .default(null),
  attribute_ids: z.array(z.string()).min(1).max(200),
  locales: z
    .array(z.string())
    .max(100)
    .default([])
    .describe('The locales asked for attributes that differ per locale'),
  entity_ids: z
    .array(z.string())
    .max(SUPPLIER_MAX_PRODUCTS)
    .nullable()
    .default(null)
    .describe('Null asks for every record of the supplier')
});

/** Suppliers: outside parties whose people sign in to the supplier portal. */
export const suppliersContract = {
  suppliers: {
    list: oc
      .meta(access({ capability: 'members.manage' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/suppliers' })
      .input(workspaceParam)
      .output(z.array(supplierSchema)),
    create: oc
      .meta(access({ capability: 'members.manage', session: true }))
      .route({ method: 'POST', path: '/workspaces/{workspace}/suppliers', successStatus: 201 })
      .input(
        workspaceParam.extend({ code: supplierCodeSchema, name: z.string().trim().min(1).max(200) })
      )
      .output(supplierSchema),
    update: oc
      .meta(access({ capability: 'members.manage', session: true }))
      .route({ method: 'PATCH', path: '/workspaces/{workspace}/suppliers/{supplier_id}' })
      .input(supplierParam.extend({ name: z.string().trim().min(1).max(200) }))
      .output(supplierSchema),
    delete: oc
      .meta(access({ capability: 'members.manage', session: true }))
      .route({ method: 'DELETE', path: '/workspaces/{workspace}/suppliers/{supplier_id}' })
      .input(supplierParam)
      .output(z.object({ ok: z.boolean() })),

    users: oc
      .meta(access({ capability: 'members.manage' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/suppliers/{supplier_id}/users' })
      .input(supplierParam)
      .output(
        z.object({
          users: z.array(supplierPersonSchema),
          invites: z.array(supplierInviteSchema)
        })
      ),
    invite: oc
      .meta(access({ capability: 'members.manage', session: true }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/suppliers/{supplier_id}/invites',
        successStatus: 201
      })
      .input(supplierParam.extend({ email: inviteEmailSchema }))
      .output(supplierInviteSchema),
    revokeInvite: oc
      .meta(access({ capability: 'members.manage', session: true }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/suppliers/{supplier_id}/invites/{invite_id}'
      })
      .input(supplierParam.extend({ invite_id: z.string() }))
      .output(z.object({ ok: z.boolean() })),
    removeUser: oc
      .meta(access({ capability: 'members.manage', session: true }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/suppliers/{supplier_id}/users/{user_id}'
      })
      .input(supplierParam.extend({ user_id: z.string() }))
      .output(z.object({ ok: z.boolean() })),

    products: oc
      .meta(access({ capability: 'members.manage' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/suppliers/{supplier_id}/products' })
      .input(supplierParam)
      .output(z.array(supplierProductSchema)),
    setProducts: oc
      .meta(access({ capability: 'members.manage', session: true }))
      .route({ method: 'PUT', path: '/workspaces/{workspace}/suppliers/{supplier_id}/products' })
      .input(
        supplierParam.extend({
          entity_ids: z.array(z.string()).max(SUPPLIER_MAX_PRODUCTS)
        })
      )
      .output(z.object({ count: z.number().int() })),

    requests: {
      list: oc
        .meta(access({ capability: 'members.manage' }))
        .route({
          method: 'GET',
          path: '/workspaces/{workspace}/suppliers/{supplier_id}/requests'
        })
        .input(supplierParam)
        .output(z.array(dataRequestSchema)),
      create: oc
        .meta(access({ capability: 'members.manage', session: true }))
        .route({
          method: 'POST',
          path: '/workspaces/{workspace}/suppliers/{supplier_id}/requests',
          successStatus: 201
        })
        .input(supplierParam.extend(createDataRequestSchema.shape))
        .output(dataRequestSchema),
      close: oc
        .meta(access({ capability: 'members.manage', session: true }))
        .route({
          method: 'POST',
          path: '/workspaces/{workspace}/suppliers/{supplier_id}/requests/{request_id}/close'
        })
        .input(requestParam)
        .output(dataRequestSchema),
      template: oc
        .meta(access({ capability: 'members.manage' }))
        .route({
          method: 'GET',
          path: '/workspaces/{workspace}/suppliers/{supplier_id}/requests/{request_id}/template',
          description:
            'A CSV file with a row per record asked for: its identifier and an empty column per ' +
            'value asked for'
        })
        .input(requestParam)
        .output(z.object({ filename: z.string(), content: z.string() }))
    }
  }
};
