import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { BULK_ACTION_MAX_RECORDS } from './bulkActionsContract';
import { entitySearchFilterSchema } from './entitiesContract';
import { recordFilterInputSchema, recordFilterSchema } from './recordFilter';
import { FORMS_MESSAGE, formsAgree, inNewForm } from './recordFilterConversion';
import { modelChangeSchema, modelImportReportSchema } from './modelTransferContract';
import { savedViewSchema } from './savedViewsContract';

/** The job types of capturing a version and of applying it; both are followed on the Jobs page. */
export const PUBLICATION_CAPTURE_JOB_TYPE = 'workspace-publication.capture';
export const PUBLICATION_APPLY_JOB_TYPE = 'workspace-publication.apply';

/** The most records a preview names. */
export const PUBLICATION_PREVIEW_TITLES = 50;
/** The most records a preview reads the content of, to tell which have changed or are referred to. */
export const PUBLICATION_PREVIEW_CONTENT = 1000;
/** The most record errors that are listed for a version. */
export const PUBLICATION_LISTED_ERRORS = 100;

/** The source of the values a workspace receives from another. */
export const upstreamSource = (workspace: string) => `upstream:${workspace}`;

export const publicationStatusSchema = z
  .enum(['offered', 'active', 'declined', 'disconnected'])
  .describe('offered: waits for the receiving workspace to accept; nothing is written before that');

const jobStateSchema = z.enum(['waiting', 'running', 'done', 'failed']);

export const publicationVersionSchema = z.object({
  number: z.number().int(),
  created_at: z.string(),
  status: z.enum(['capturing', 'ready', 'failed']),
  error: z.string().nullable(),
  selected_records: z.number().int().nullable(),
  referenced_records: z
    .number()
    .int()
    .nullable()
    .describe('Records published only because others refer to them'),
  asset_count: z
    .number()
    .int()
    .nullable()
    .describe(
      'The assets that the records use. Null for a version made before they were published'
    ),
  notes: z.array(z.string()).describe('What was left out, such as references to withheld records'),
  apply: z.object({
    status: jobStateSchema.nullable().describe('Null when it has not been asked for'),
    applied_at: z.string().nullable(),
    error: z.string().nullable(),
    failed_records: z.number().int().describe('Records with errors, which can be listed'),
    run_id: z.string().nullable()
  })
});

const selectionFields = {
  entity_type_id: z.string(),
  ids: z.array(z.string()).min(1).max(BULK_ACTION_MAX_RECORDS).optional(),
  record_filter: recordFilterInputSchema
    .optional()
    .describe('Search criteria; the records are those that match when a version is made'),
  filter: entitySearchFilterSchema
    .optional()
    .describe('Search criteria from before record_filter')
    .meta({ deprecated: true }),
  view_id: z
    .string()
    .optional()
    .describe(
      'A saved view shared with the workspace, whose criteria are followed as they are when a version is made'
    )
};

/** The records of one type to publish: those named, or those that match when a version is made. */
export const publicationSelectionSchema = z
  .object(selectionFields)
  .refine(
    ({ ids, record_filter, filter, view_id }) =>
      [ids, record_filter ?? filter, view_id].filter(given => given !== undefined).length === 1,
    { message: 'Give one of ids, record_filter, filter or view_id' }
  )
  .refine(formsAgree(), { message: FORMS_MESSAGE })
  .transform(inNewForm);

const savedSelectionSchema = z.object({
  ...selectionFields,
  record_filter: recordFilterSchema.optional(),
  view: z
    .object({
      name: z.string(),
      record_filter: recordFilterSchema,
      filter: savedViewSchema.shape.query
    })
    .nullable()
    .describe('The view followed; null for other selections and when it can no longer be used')
});

const titledRecordSchema = z.object({ id: z.string(), title: z.string().nullable() });

export const publicationStructurePreviewSchema = z.object({
  total: z.number().int(),
  items: z.array(
    z.object({
      id: z.string(),
      title: z.string().nullable(),
      field: z.enum(['family_id', 'parent_id']),
      from: z.string().nullable(),
      to: z.string().nullable(),
      action: z.enum(['change', 'preserved', 'blocked'])
    })
  )
});

export type PublicationStructurePreview = z.infer<typeof publicationStructurePreviewSchema>;

const publicationFields = {
  id: z.string(),
  name: z.string(),
  status: publicationStatusSchema,
  created_at: z.string(),
  latest_version: publicationVersionSchema.nullable(),
  applied_version: z.number().int().nullable()
};

export const workspacePublicationSchema = z.object({
  ...publicationFields,
  target_workspace: z.string(),
  selections: z.array(savedSelectionSchema),
  withdraw_unmatched: z
    .boolean()
    .describe(
      'Whether records that stop matching the criteria are withdrawn. Otherwise they stay in the ' +
        'receiving workspace as last received'
    ),
  withdrawn: z
    .array(titledRecordSchema)
    .describe('Records held back although the selection has them, with everything below them')
});

const mappingCode = z.string().min(1).max(100);
const mappingList = z
  .array(z.object({ source: mappingCode, target: mappingCode }))
  .max(200)
  .refine(
    list =>
      new Set(list.map(pair => pair.source)).size === list.length &&
      new Set(list.map(pair => pair.target)).size === list.length,
    'Map each one once'
  );
const mappingFields = {
  category_trees: mappingList,
  channels: mappingList,
  catalogs: mappingList
};

export const publicationMappingsSchema = z
  .object(mappingFields)
  .describe('Which of its own the receiving workspace takes upstream content into');

const codeLabels = z.array(z.object({ code: z.string(), label: z.string() }));

export const workspaceSubscriptionSchema = z.object({
  ...publicationFields,
  source_workspace: z.object({ id: z.string(), name: z.string() }),
  auto_apply: z.boolean().describe('Applies each version as soon as it is published'),
  mappings: publicationMappingsSchema,
  offered: z
    .object({ category_trees: codeLabels, channels: codeLabels, catalogs: codeLabels })
    .describe('What the latest version has content for. Empty unless connected')
});

const workspaceParam = z.object({ workspace: z.string() });
const params = workspaceParam.extend({ id: z.string() });
const versionParams = params.extend({ version: z.coerce.number().int().positive() });
const name = z.string().trim().min(1).max(200);
const selections = z
  .array(publicationSelectionSchema)
  .max(50)
  .refine(
    list => new Set(list.map(selection => selection.entity_type_id)).size === list.length,
    'Give one selection for each entity type'
  );
const recordIds = z.array(z.string()).min(1).max(1000);
const referencedCount = z
  .number()
  .int()
  .nullable()
  .describe(
    `Records that come along because others refer to them. Null when more than ${PUBLICATION_PREVIEW_CONTENT} are published`
  );
const ok = z.object({ ok: z.boolean() });

const schemaAccess = access({ capability: 'schema.edit' });
/** Connecting workspaces is for a person to decide. */
const personAccess = access({ capability: 'schema.edit', session: true });

export const workspacePublicationsContract = {
  publications: {
    list: oc
      .meta(schemaAccess)
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/publications',
        description: 'What this workspace publishes to other workspaces'
      })
      .input(workspaceParam)
      .output(z.array(workspacePublicationSchema)),
    create: oc
      .meta(personAccess)
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/publications',
        successStatus: 201,
        description:
          'Offers a selection of records to another workspace, which has to accept it. Whether ' +
          'the other workspace exists is not told'
      })
      .input(
        workspaceParam.extend({
          target_workspace: z.string().min(1).max(40),
          name,
          selections,
          withdraw_unmatched: z.boolean().default(false)
        })
      )
      .output(workspacePublicationSchema),
    update: oc
      .meta(schemaAccess)
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/publications/{id}',
        description: 'Changes the name and selections, which the next version is made from'
      })
      .input(
        params.extend({
          name,
          selections,
          withdraw_unmatched: z.boolean().optional().describe('Unchanged when left out')
        })
      )
      .output(workspacePublicationSchema),
    offer: oc
      .meta(personAccess)
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/publications/{id}/offer',
        description: 'Offers it again after the other workspace declined or disconnected'
      })
      .input(params)
      .output(workspacePublicationSchema),
    delete: oc
      .meta(personAccess)
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/publications/{id}',
        description:
          'Stops publishing. The other workspace keeps its records, and a later publication to ' +
          'it continues with them'
      })
      .input(params)
      .output(ok),
    previewSelection: oc
      .meta(schemaAccess)
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/publications/preview-selection',
        description: 'What a selection that is not saved yet would publish now. Changes nothing'
      })
      .input(workspaceParam.extend({ selection: publicationSelectionSchema }))
      .output(
        z.object({
          matched: z.number().int().describe('Records that are named or match now'),
          not_active: z
            .number()
            .int()
            .describe('Those left out as they, or a record above them, are not active'),
          variant_relatives: z
            .number()
            .int()
            .describe('Variant parents and variants that come along'),
          referenced: referencedCount
        })
      ),
    preview: oc
      .meta(schemaAccess)
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/publications/{id}/preview',
        description:
          'What publishing now would add, withdraw or change structurally, compared to the latest version'
      })
      .input(params)
      .output(
        z.object({
          records: z.number().int(),
          added: z.number().int(),
          updated: z
            .number()
            .int()
            .nullable()
            .describe(
              `Records with other content than in the latest version. Null when more than ${PUBLICATION_PREVIEW_CONTENT} are published`
            ),
          referenced: referencedCount,
          kept: z
            .number()
            .int()
            .describe('Records that stopped matching and stay as they were last received'),
          withdrawn: z.number().int(),
          withdrawn_records: z.array(titledRecordSchema),
          structure_changes: publicationStructurePreviewSchema
        })
      ),
    publish: oc
      .meta(schemaAccess)
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/publications/{id}/versions',
        successStatus: 201,
        description:
          'Captures the selection, with the schema, variant ancestors and referenced records it ' +
          'needs, as a new version'
      })
      .input(params)
      .output(publicationVersionSchema),
    versions: oc
      .meta(schemaAccess)
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/publications/{id}/versions',
        description: 'The latest versions, newest first'
      })
      .input(params)
      .output(z.array(publicationVersionSchema)),
    withdraw: oc
      .meta(schemaAccess)
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/publications/{id}/withdraw',
        description:
          'Holds records back, with everything below them. The next version archives them in the ' +
          'receiving workspace, where their values and history are kept'
      })
      .input(params.extend({ record_ids: recordIds }))
      .output(workspacePublicationSchema),
    reinstate: oc
      .meta(schemaAccess)
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/publications/{id}/reinstate',
        description: 'No longer holds the records back'
      })
      .input(params.extend({ record_ids: recordIds }))
      .output(workspacePublicationSchema)
  },
  subscriptions: {
    list: oc
      .meta(schemaAccess)
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/subscriptions',
        description: 'What other workspaces offer or publish to this one'
      })
      .input(workspaceParam)
      .output(z.array(workspaceSubscriptionSchema)),
    accept: oc
      .meta(personAccess)
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/subscriptions/{id}/accept',
        description: 'Accepts the offer. Versions applied automatically are written as the caller'
      })
      .input(params.extend({ auto_apply: z.boolean().default(false) }))
      .output(workspaceSubscriptionSchema),
    update: oc
      .meta(personAccess)
      .route({ method: 'PATCH', path: '/workspaces/{workspace}/subscriptions/{id}' })
      .input(params.extend({ auto_apply: z.boolean() }))
      .output(workspaceSubscriptionSchema),
    setMappings: oc
      .meta(personAccess)
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/subscriptions/{id}/mappings',
        description:
          'Chooses which category trees, channels and catalogs of the publishing workspace are ' +
          'received, and into which of this one. The applied version is then applied again. What ' +
          'was received before stays where it is'
      })
      .input(params.extend(mappingFields))
      .output(workspaceSubscriptionSchema),
    disconnect: oc
      .meta(personAccess)
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/subscriptions/{id}/disconnect',
        description: 'Declines the offer, or stops receiving. Records received are kept'
      })
      .input(params)
      .output(workspaceSubscriptionSchema),
    versions: oc
      .meta(schemaAccess)
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/subscriptions/{id}/versions',
        description: 'The latest versions, newest first'
      })
      .input(params)
      .output(z.array(publicationVersionSchema)),
    preview: oc
      .meta(schemaAccess)
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/subscriptions/{id}/versions/{version}/preview',
        description: 'What applying the version would do. Changes nothing'
      })
      .input(versionParams)
      .output(
        z.object({
          schema_changes: z.array(modelChangeSchema),
          problems: modelImportReportSchema.shape.problems,
          mismatched_attributes: z
            .array(z.string())
            .describe('Attributes that have another type here; their values are skipped'),
          added: z.number().int(),
          existing: z.number().int(),
          updated: z
            .number()
            .int()
            .describe('Those already here with other content than was last received'),
          withdrawn: z.number().int(),
          withdrawn_records: z.array(titledRecordSchema),
          structure_changes: publicationStructurePreviewSchema,
          new_categories: z
            .number()
            .int()
            .describe('Categories that would be created in the mapped trees')
        })
      ),
    errors: oc
      .meta(schemaAccess)
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/subscriptions/{id}/versions/{version}/errors',
        description: `What could not be applied, the first ${PUBLICATION_LISTED_ERRORS} errors`
      })
      .input(versionParams)
      .output(
        z.array(
          z.object({
            source_id: z
              .string()
              .nullable()
              .describe('The record, or asset, in the upstream workspace'),
            entity_id: z.string().nullable().describe('The record here; null if not created'),
            entity_type_id: z
              .string()
              .nullable()
              .describe('The type of the record, if it exists here'),
            title: z.string().nullable(),
            field: z.string().nullable(),
            message: z.string()
          })
        )
      ),
    apply: oc
      .meta(schemaAccess)
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/subscriptions/{id}/versions/{version}/apply',
        description:
          'Applies the version in a job. An older version than the one applied is refused; the ' +
          'applied one can be applied again, which retries the records that had errors'
      })
      .input(versionParams)
      .output(publicationVersionSchema)
  }
};

export type PublicationSelection = z.infer<typeof publicationSelectionSchema>;
export type PublicationSelectionInput = z.input<typeof publicationSelectionSchema>;
export type WorkspacePublication = z.infer<typeof workspacePublicationSchema>;
export type WorkspaceSubscription = z.infer<typeof workspaceSubscriptionSchema>;
export type PublicationVersion = z.infer<typeof publicationVersionSchema>;
export type PublicationStatus = z.infer<typeof publicationStatusSchema>;
export type PublicationMappings = z.infer<typeof publicationMappingsSchema>;
