import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { entitySearchFilterSchema, listOptionsSchema } from './entitiesContract';
import { viewFormsAgree } from './recordFilterConversion';
import { recordFilterInputSchema, recordFilterSchema } from './recordFilter';

/** The most attribute columns a view keeps. */
export const SAVED_VIEW_MAX_COLUMNS = 50;

export const savedViewVisibilities = ['private', 'workspace'] as const;
export const savedViewVisibilitySchema = z.enum(savedViewVisibilities);
export type SavedViewVisibility = z.infer<typeof savedViewVisibilitySchema>;

const nameSchema = z.string().trim().min(1).max(100);
const columnsSchema = z
  .array(z.string())
  .max(SAVED_VIEW_MAX_COLUMNS)
  .nullable()
  .describe('Attribute ids shown as columns; null for the key attributes');
const querySchema = entitySearchFilterSchema
  .extend({
    completeness_max: z
      .number()
      .int()
      .min(99)
      .max(99)
      .optional()
      .describe('99 keeps only incomplete records, which is all a view can ask of completeness')
  })
  .describe('What narrows the list, from before record_filter; it holds the list options too')
  .meta({ deprecated: true });

const oneForm = { message: 'query asks something else than record_filter and list_options' };

export const savedViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  entity_type_id: z.string(),
  visibility: savedViewVisibilitySchema,
  // A view saved before searches had a minimum length may hold a shorter one
  record_filter: recordFilterSchema,
  list_options: listOptionsSchema,
  query: querySchema
    .extend({ q: z.string().optional() })
    .optional()
    .describe('The filter in the old form; left out when it cannot say the same')
    .meta({ deprecated: true }),
  columns: columnsSchema,
  owned: z.boolean().describe('Whether the caller made it'),
  owner_name: z.string(),
  watching: z.boolean().describe('Whether the caller is told when its matches change'),
  created_at: z.string(),
  updated_at: z.string()
});

export type SavedView = z.infer<typeof savedViewSchema>;

const workspaceParam = z.object({ workspace: z.string() });
const viewParams = workspaceParam.extend({ id: z.string() });
const forPerson = access({ capability: 'data.view', session: true });
const viewPath = '/workspaces/{workspace}/saved-views/{id}' as const;

/** Saved record lists. They belong to people, so API tokens cannot use them. */
export const savedViewsContract = {
  savedViews: {
    list: oc
      .meta(forPerson)
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/saved-views',
        description: "The caller's own views and those shared with the workspace, by name"
      })
      .input(workspaceParam.extend({ entity_type_id: z.string().optional() }))
      .output(z.array(savedViewSchema)),
    get: oc
      .meta(forPerson)
      .route({ method: 'GET', path: viewPath })
      .input(viewParams)
      .output(savedViewSchema),
    create: oc
      .meta(forPerson)
      .route({ method: 'POST', path: '/workspaces/{workspace}/saved-views', successStatus: 201 })
      .input(
        workspaceParam
          .extend({
            name: nameSchema,
            entity_type_id: z.string(),
            visibility: savedViewVisibilitySchema.default('private'),
            record_filter: recordFilterInputSchema.optional(),
            list_options: listOptionsSchema.optional(),
            query: querySchema.optional(),
            columns: columnsSchema.default(null)
          })
          .refine(viewFormsAgree, oneForm)
          .refine(given => given.query !== undefined || given.record_filter !== undefined, {
            message: 'Give a record_filter'
          })
      )
      .output(savedViewSchema),
    update: oc
      .meta(forPerson)
      .route({ method: 'PATCH', path: viewPath, description: 'Only the owner can change a view' })
      .input(
        viewParams
          .extend({
            name: nameSchema.optional(),
            visibility: savedViewVisibilitySchema.optional(),
            record_filter: recordFilterInputSchema.optional(),
            list_options: listOptionsSchema.optional(),
            query: querySchema.optional(),
            columns: columnsSchema.optional()
          })
          .refine(viewFormsAgree, oneForm)
      )
      .output(savedViewSchema),
    delete: oc
      .meta(forPerson)
      .route({
        method: 'DELETE',
        path: viewPath,
        description: 'The owner can delete a view, and a workspace administrator a shared one'
      })
      .input(viewParams)
      .output(z.object({ deleted: z.boolean() })),
    watch: oc
      .meta(forPerson)
      .route({
        method: 'PUT',
        path: `${viewPath}/watch`,
        description: 'Notifies the caller in their inbox when records enter or leave the view'
      })
      .input(viewParams)
      .output(savedViewSchema),
    unwatch: oc
      .meta(forPerson)
      .route({ method: 'DELETE', path: `${viewPath}/watch` })
      .input(viewParams)
      .output(savedViewSchema)
  }
};
