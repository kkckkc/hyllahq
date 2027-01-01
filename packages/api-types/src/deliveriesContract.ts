import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { channelFieldSampleSchema, FIELD_PREVIEW_RECORDS } from './channelsContract';
import {
  amazonItemStatusSchema,
  amazonProductTypeSchema,
  amazonProductTypeSummarySchema,
  amazonSettingsSchema
} from './amazon';
import { fileColumnSourceSchema } from './deliveryColumns';
import { liveSelectionSchema, liveSettingsSchema, liveStateSchema } from './liveDelivery';
import { gdsnItemStatusSchema, gdsnResponseResultSchema, gdsnSettingsSchema } from './gdsn';
import { templateLimitSchema } from './templateLimit';
import { merchantItemStatusSchema, merchantSettingsSchema } from './googleMerchant';

export const DELIVERY_JOB_TYPE = 'delivery.channel';
export const DELIVERY_ALL_REJECTED_MESSAGE = 'No records passed delivery validation';

/** local writes to a folder of the server, and is there only in development installations. */
export const DELIVERY_METHODS = [
  'file',
  'http',
  's3',
  'sftp',
  'local',
  'amazon',
  'google_merchant'
] as const;
export const deliveryMethodSchema = z.enum(DELIVERY_METHODS);
export type DeliveryMethod = z.infer<typeof deliveryMethodSchema>;

/**
 * google_xml is a Google Shopping product feed, as RSS 2.0, and openai_jsonl an OpenAI commerce
 * product feed, as JSON Lines, and bmecat_xml a BMEcat 2005 catalog with ETIM classification.
 * gdsn_xml sends the records that are new or changed to a GDSN data pool, as GS1 XML 3.1.
 * amazon_listings keeps Amazon listings up to date through the Selling Partner API, and goes with
 * the amazon method only. google_merchant puts products in Google Merchant Center through the
 * Merchant API, and goes with the google_merchant method only.
 */
export const DELIVERY_FORMATS = [
  'json',
  'csv',
  'google_xml',
  'openai_jsonl',
  'bmecat_xml',
  'gdsn_xml',
  'amazon_listings',
  'google_merchant'
] as const;
export const deliveryFormatSchema = z.enum(DELIVERY_FORMATS);
export type DeliveryFormat = z.infer<typeof deliveryFormatSchema>;

export const FEED_FORMATS = ['google_xml', 'openai_jsonl', 'bmecat_xml'] as const;
export type FeedFormat = (typeof FEED_FORMATS)[number];

/** A feed holds all of its products in one file with a set layout, and replaces itself. */
export const isFeedFormat = (format: DeliveryFormat): format is FeedFormat =>
  (FEED_FORMATS as readonly DeliveryFormat[]).includes(format);

/** The job that sends only the values of the fast path that changed, such as price and stock. */
export const FAST_PATH_JOB_TYPE = 'delivery.fast-path';

/** How often changes of the fast path are looked for. */
export const FAST_PATH_MINUTES = 5;

/** Whether a target can be sent updates of single records between its full deliveries. */
export const supportsFastPath = (method: DeliveryMethod, format: DeliveryFormat) =>
  (method === 'amazon' && format === 'amazon_listings') ||
  ((format === 'json' || format === 'csv') &&
    (method === 'http' || method === 's3' || method === 'sftp' || method === 'local'));

/** What a target that follows live data is sent: all it is to have, or only what changed. */
export const deliverySendSchema = z.enum(['everything', 'changes']);
export type DeliverySend = z.infer<typeof deliverySendSchema>;

/** Whether a target can be sent only what changed since it was last sent something. */
export const supportsChanges = (method: DeliveryMethod, format: DeliveryFormat) =>
  (format === 'json' || format === 'csv') &&
  (method === 'http' || method === 's3' || method === 'sftp' || method === 'local');

/** The columns that a CSV file for a target that is sent only changes has before its own. */
export const CHANGES_COLUMNS = ['delivery', 'operation', 'entity_id', 'redirect_url'] as const;

/**
 * What a JSON or CSV file has of the assets of each record. With files they are uploaded beside it, and
 * it refers to them by path. In a file with a layout the columns decide whether there are any.
 */
export const DELIVERY_ASSETS = ['none', 'links', 'files'] as const;
export const deliveryAssetsSchema = z.enum(DELIVERY_ASSETS);
export type DeliveryAssets = z.infer<typeof deliveryAssetsSchema>;

/** Whether a format can hold the assets of records as a list. */
export const supportsAssets = (format: DeliveryFormat) => format === 'json' || format === 'csv';

/** Whether the files of assets can be uploaded to where the file of a target goes. */
export const supportsAssetFiles = (method: DeliveryMethod, format: DeliveryFormat) =>
  supportsAssets(format) && (method === 's3' || method === 'sftp' || method === 'local');

/** The folder, beside the file of a target, that the files of assets are uploaded to. */
export const DEFAULT_ASSETS_FOLDER = 'assets';
const assetsFolderSchema = z.string().trim().min(1).max(200);

/** What decides the content of a target: the data as it is now, or what releases froze. */
export const deliveryFollowsSchema = z.enum(['live', 'releases']);
export type DeliveryFollows = z.infer<typeof deliveryFollowsSchema>;

/** Whether a target can be sent releases. A data pool is sent changes of live data instead. */
export const supportsReleases = (format: DeliveryFormat) => format !== 'gdsn_xml';

/** Whether a release can be rolled back on a target. */
export const supportsRollback = (format: DeliveryFormat) =>
  supportsReleases(format) && format !== 'amazon_listings' && format !== 'google_merchant';

const fastPathFieldSchema = z.string().trim().min(1).max(100);

export const fastPathSchema = z
  .object({
    fields: z
      .array(fastPathFieldSchema)
      .min(1)
      .max(20)
      .describe(
        'The fields of the shaped export that are sent when they change; for Amazon, the price or stock field of the target'
      ),
    key_fields: z
      .array(fastPathFieldSchema)
      .max(10)
      .default([])
      .describe(
        'Fields sent along for the receiver to find the record by, such as the SKU; none for Amazon'
      )
  })
  .refine(
    ({ fields, key_fields }) =>
      new Set([...fields, ...key_fields]).size === fields.length + key_fields.length,
    'Use each field only once'
  );
export type FastPath = z.infer<typeof fastPathSchema>;

/** The job that fetches the responses of a data pool from the SFTP server of a target. */
export const GDSN_RESPONSE_JOB_TYPE = 'delivery.gdsn-responses';

export const DELIVERY_RUN_STATUSES = [
  'queued',
  'running',
  'succeeded',
  'skipped',
  'failed'
] as const;
export const deliveryRunStatusSchema = z.enum(DELIVERY_RUN_STATUSES);
export type DeliveryRunStatus = z.infer<typeof deliveryRunStatusSchema>;

export const DELIVERY_TRIGGERS = ['manual', 'schedule'] as const;
export const deliveryTriggerSchema = z.enum(DELIVERY_TRIGGERS);

/** Why a scheduled run sent a target nothing. */
export const DELIVERY_SKIP_REASONS = ['no_matches', 'unchanged', 'in_progress', 'paused'] as const;
export type DeliverySkipReason = (typeof DELIVERY_SKIP_REASONS)[number];
/** Why the criteria of a target could not be used. */
export const DELIVERY_CRITERIA_REASONS = [
  'view_unavailable',
  'broken_criteria',
  'not_scored',
  'not_ready',
  'owner_access'
] as const;
export const deliveryReasonSchema = z.enum([
  ...DELIVERY_SKIP_REASONS,
  ...DELIVERY_CRITERIA_REASONS,
  'missing_sources'
]);
export type DeliveryReason = z.infer<typeof deliveryReasonSchema>;

/**
 * Where a delivery goes, without its credentials. Which fields are used depends on the method:
 * http takes url; s3 takes bucket, region, access_key_id and optionally prefix and endpoint; sftp
 * takes host, port, path (the directory), username and host_key_sha256; local optionally takes path.
 * Fields a method does not use are dropped.
 */
export const deliveryConfigSchema = z.object({
  url: z
    .url({ protocol: /^https?$/ })
    .max(2000)
    .optional(),
  bucket: z.string().trim().min(3).max(63).optional(),
  prefix: z.string().trim().max(500).optional().describe('Put before the name of the file'),
  region: z.string().trim().min(1).max(50).optional(),
  endpoint: z
    .url({ protocol: /^https?$/ })
    .max(2000)
    .optional()
    .describe('For S3-compatible services; leave out for AWS S3'),
  access_key_id: z.string().trim().min(1).max(200).optional(),
  host: z.string().trim().min(1).max(255).optional(),
  port: z.number().int().min(1).max(65_535).optional(),
  path: z
    .string()
    .trim()
    .max(500)
    .optional()
    .describe(
      'The directory the file is put in. For local, a folder below the one of the installation; without it the target gets one of its own'
    ),
  username: z.string().trim().min(1).max(200).optional(),
  host_key_sha256: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe(
      'The SHA-256 fingerprint of the host key of the server, as `ssh-keygen -lf` prints it (SHA256:...)'
    )
});
export type DeliveryConfig = z.infer<typeof deliveryConfigSchema>;

export const deliveryValueTypes = ['string', 'number', 'boolean', 'array', 'object'] as const;
const deliveryValueTypeSchema = z.enum(deliveryValueTypes);

const validationRuleSchema = z
  .object({
    field: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .describe('The name in the shaped export values, or with `of` that of a column'),
    of: z
      .literal('column')
      .optional()
      .describe(
        'For a rule about the text of a column with a template, by the name of the column. Leave it out for a field of the channel'
      ),
    required: z.boolean().default(false),
    type: deliveryValueTypeSchema.optional(),
    max_length: z.number().int().positive().optional(),
    allowed_values: z.array(z.string().min(1).max(500)).min(1).max(100).optional()
  })
  .refine(
    rule =>
      rule.required ||
      rule.type !== undefined ||
      rule.max_length !== undefined ||
      rule.allowed_values !== undefined,
    'Add at least one check'
  )
  .refine(
    rule =>
      (rule.max_length === undefined && rule.allowed_values === undefined) ||
      rule.type === 'string',
    'Maximum length and allowed values require the string type'
  );
export type DeliveryValidationRule = z.infer<typeof validationRuleSchema>;

const validationRulesSchema = z
  .array(validationRuleSchema)
  .max(100)
  .refine(
    rules =>
      new Set(rules.map(rule => `${rule.of ?? 'field'} ${rule.field}`)).size === rules.length,
    'Use each field only once'
  );

export const MAX_DELIVERY_COLUMNS = 200;

const templateColumnSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .describe('The CSV header, or the JSON field; in JSON, dots make nested objects'),
  source: fileColumnSourceSchema
});
export type DeliveryTemplateColumn = z.infer<typeof templateColumnSchema>;

const outputTemplateSchema = z
  .array(templateColumnSchema)
  .min(1)
  .max(MAX_DELIVERY_COLUMNS)
  .refine(
    columns => new Set(columns.map(column => column.name)).size === columns.length,
    'Use each column name only once'
  );

/** Whether the files of a target hold the assets of records. In a layout, its columns decide. */
export const sendsAssets = ({
  format,
  assets,
  output_template
}: {
  format: DeliveryFormat;
  assets: DeliveryAssets;
  output_template: readonly DeliveryTemplateColumn[] | null;
}) =>
  supportsAssets(format) &&
  (output_template === null
    ? assets !== 'none'
    : output_template.some(({ source }) => source.type === 'assets'));

/** Whether a target is uploaded the files of the assets that its own files refer to. */
export const sendsAssetFiles = (
  target: Parameters<typeof sendsAssets>[0] & { method: DeliveryMethod }
) =>
  target.assets === 'files' &&
  supportsAssetFiles(target.method, target.format) &&
  sendsAssets(target);

/** Why the file of an asset could not be uploaded. */
export const ASSET_PROBLEMS = ['missing', 'changed', 'unreadable', 'refused'] as const;
export type AssetProblem = (typeof ASSET_PROBLEMS)[number];

const rejectionReasonSchema = z.discriminatedUnion('code', [
  z.object({ code: z.literal('required') }),
  z.object({ code: z.literal('type'), expected: deliveryValueTypeSchema }),
  z.object({ code: z.literal('max_length'), limit: z.number().int() }),
  z.object({ code: z.literal('max_items'), limit: z.number().int() }),
  z.object({ code: z.literal('allowed_values') }),
  z.object({ code: z.literal('format') }),
  z.object({ code: z.literal('duplicate') }),
  z.object({ code: z.literal('child') }),
  z.object({ code: z.literal('refused'), message: z.string().max(1000) }),
  z
    .object({ code: z.literal('check'), message: z.string().max(1000) })
    .describe('The record fails a check that blocks; the field is the name of the rule'),
  z
    .object({ code: z.literal('asset'), problem: z.enum(ASSET_PROBLEMS) })
    .describe(
      'The file of an asset of the record could not be uploaded; the field is the name of the asset. missing: it is not in storage or the DAM; changed: the DAM has another file by now; refused: the receiver did not take it'
    ),
  z
    .object({ code: z.literal('processing'), message: z.string().max(1000) })
    .describe('Found by the receiver after it took the record')
]);
export const deliveryRejectionSchema = z.object({
  entity_id: z.string(),
  field: z.string(),
  reason: rejectionReasonSchema
});
export type DeliveryRejection = z.infer<typeof deliveryRejectionSchema>;

export const deliveryRunSchema = z.object({
  id: z.string(),
  target_id: z.string(),
  release_id: z.string().nullable().describe('The release sent, when visible to the caller'),
  status: deliveryRunStatusSchema,
  trigger: deliveryTriggerSchema,
  delist: z.boolean().describe('Only takes archived records off the target'),
  fast_path: z.boolean().describe('Only sends the changed values of the fast path'),
  content: z
    .enum(['full', 'changes'])
    .nullable()
    .describe(
      'Whether it held everything or only what changed, for a target that is sent only changes; null for other deliveries'
    ),
  records: z
    .number()
    .int()
    .describe('Records in the delivery; with content, those sent and not those removed'),
  removed_records: z
    .number()
    .int()
    .describe('Records it took off a target that is sent only changes'),
  rejected_records: z
    .number()
    .int()
    .nonnegative()
    .nullable()
    .describe(
      'Records held back by validation, or that the receiver refused or later disapproved; null when the caller cannot see the report'
    ),
  bytes: z.number().int().describe('The size of what was delivered, without the files of assets'),
  assets_only: z
    .boolean()
    .describe('Only uploads the files of the assets of what the target holds, and sends no data'),
  assets_uploaded: z.number().int().describe('Files of assets that were uploaded'),
  assets_skipped: z.number().int().describe('Files of assets that the target had already'),
  assets_failed: z.number().int().describe('Files of assets that could not be uploaded'),
  assets_bytes: z.number().int().describe('The size of the files of assets that were uploaded'),
  file_id: z.string().nullable().describe('The file kept for a download, for the file method'),
  can_download: z
    .boolean()
    .describe('The caller may download the file: they can see all the data it holds'),
  written_path: z
    .string()
    .nullable()
    .describe(
      'Where the local method wrote on the disk of the server: the file, or the folder of several'
    ),
  reason: deliveryReasonSchema
    .nullable()
    .describe(
      'Why it was skipped, or why its criteria could not be used. missing_sources: attributes that the format requires have no source, which the error names'
    ),
  error: z.string().nullable(),
  created_at: z.string(),
  started_at: z.string().nullable(),
  finished_at: z.string().nullable()
});
export type DeliveryRun = z.infer<typeof deliveryRunSchema>;

export const channelRunSchema = deliveryRunSchema.extend({
  target: z.string().describe('The name of the delivery target')
});
export type ChannelRun = z.infer<typeof channelRunSchema>;

export const leftOutReasonSchema = z.enum([
  'disabled',
  'follows_releases',
  'in_progress',
  'missing_sources'
]);
export type LeftOutReason = z.infer<typeof leftOutReasonSchema>;

export const channelWaitingSchema = z.object({
  deliveries: z.number().int().describe('Targets that get live data once'),
  releases: z.number().int().describe('Releases and rollbacks whose time has come'),
  removals: z.number().int().describe('Records to take off, counted for each target')
});
export type ChannelWaiting = z.infer<typeof channelWaitingSchema>;

const criteriaMatchSchema = z.object({
  matched: z.number().int().nullable().describe('Products of the channel that match now'),
  problem: z
    .enum(DELIVERY_CRITERIA_REASONS)
    .nullable()
    .describe('Why the criteria cannot be used for the target')
});

export const livePreviewSchema = criteriaMatchSchema.extend({ target_id: z.string() });
export type LivePreview = z.infer<typeof livePreviewSchema>;

const rollbackSetupSchema = z.enum(['off', 'track', 'empty']);
export type RollbackSetup = z.infer<typeof rollbackSetupSchema>;

export const deliveryTargetSchema = z.object({
  id: z.string(),
  workspace: z.string(),
  channel: z.string(),
  name: z.string(),
  method: deliveryMethodSchema,
  format: deliveryFormatSchema,
  locale: z.string().describe('The locale of the values; empty for none'),
  follows: deliveryFollowsSchema
    .nullable()
    .describe(
      'What decides the content: live data, or releases and rollbacks. Null for a target from before this was chosen that takes both until someone chooses'
    ),
  send: deliverySendSchema.describe(
    'Everything each time, or only the records that are new, changed or gone after a first full delivery'
  ),
  config: deliveryConfigSchema,
  validation_rules: validationRulesSchema,
  output_template: outputTemplateSchema
    .nullable()
    .describe(
      'The columns or fields of the file, in order. null sends the whole shaped export or, in a format with attribute names of its own, the fields of the channel with those names'
    ),
  assets: deliveryAssetsSchema.describe(
    'Whether a JSON or CSV file without an output_template lists the assets of each record, with links to the images or with the paths of files that are uploaded before it. With a template its columns decide whether it has assets, and files has their url hold the path'
  ),
  assets_folder: assetsFolderSchema.describe(
    'The folder the files of assets are uploaded to, below the one of the data file'
  ),
  missing_sources: z
    .array(z.string())
    .describe(
      'The attributes that the format requires of every product and that nothing is sent for. Until there are none, the target is sent no live data and its automatic updates cannot be turned on'
    ),
  gdsn: gdsnSettingsSchema.nullable().describe('The settings of a gdsn_xml target'),
  amazon: amazonSettingsSchema.nullable().describe('The settings of an amazon_listings target'),
  merchant: merchantSettingsSchema.nullable().describe('The settings of a google_merchant target'),
  fast_path: fastPathSchema
    .nullable()
    .describe(
      'Fields, such as price and stock, whose changes are sent every few minutes between full deliveries; null for none'
    ),
  rollback_enabled: z.boolean(),
  has_secret: z
    .boolean()
    .describe(
      'Whether a secret is stored: the signing secret of http, the secret access key of s3, the password or private key of sftp, the client secret and refresh token of amazon (as JSON with client_secret and refresh_token), the key of the service account of google_merchant (the JSON file Google gives, with client_email and private_key). file and local have none. It is never returned'
    ),
  enabled: z.boolean().describe('A disabled target is paused: it is not sent anything by itself'),
  live: liveStateSchema
    .nullable()
    .describe(
      'How it is kept up to date by itself, whose criteria hold for every delivery of live data to it; null when it is only delivered to by hand, or with releases'
    ),
  owner: z.string().describe('The user whose access a delivery uses: who saved the target last'),
  last_run: deliveryRunSchema
    .nullable()
    .describe('The latest delivery, other than those of the fast path'),
  last_fast_run: deliveryRunSchema.nullable().describe('The latest delivery of the fast path'),
  created_at: z.string(),
  updated_at: z.string()
});
export type DeliveryTarget = z.infer<typeof deliveryTargetSchema>;

/** Refused instead of ignored, so that nobody believes that a schedule was saved. */
const noRecurrence = z
  .null({ error: 'The schedule of a target is in live' })
  .optional()
  .meta({ deprecated: true });

const workspaceParam = z.object({ workspace: z.string() });
const channelParams = workspaceParam.extend({ channel: z.string() });
const targetParams = channelParams.extend({ id: z.string() });
const name = z.string().trim().min(1).max(100);
const locale = z.string().max(35);
const secret = z.string().min(1).max(20_000);

/**
 * Delivery targets send what a channel exports to a file, a URL, an S3 bucket or an SFTP server, on
 * demand or on a schedule. A delivery holds what the user who saved the target could see.
 */
export const deliveriesContract = {
  deliveries: {
    list: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/channels/{channel}/deliveries'
      })
      .input(channelParams)
      .output(z.array(deliveryTargetSchema)),
    methods: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/delivery-methods',
        description: 'The methods this installation can deliver by'
      })
      .input(workspaceParam)
      .output(z.array(deliveryMethodSchema)),
    undecided: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/undecided-deliveries',
        description:
          'The targets of every channel that take both live data and releases, until someone chooses which they follow'
      })
      .input(workspaceParam)
      .output(
        z.array(deliveryTargetSchema.pick({ id: true, channel: true, name: true, format: true }))
      ),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/channels/{channel}/deliveries',
        successStatus: 201,
        description:
          'The local method is refused unless the installation offers it. The credentials of every method but file and local need AI_ENCRYPTION_KEY to be set on the server. Private network addresses are refused unless the installation allows them for webhooks. Automatic updates are refused, with the names in missing_sources of the error, while attributes that the format requires have no source'
      })
      .input(
        channelParams.extend({
          name,
          method: deliveryMethodSchema,
          format: deliveryFormatSchema.default('json'),
          locale: locale.default(''),
          follows: deliveryFollowsSchema
            .default('live')
            .describe('Cannot be changed later. Releases need a format that takes them'),
          send: deliverySendSchema
            .default('everything')
            .describe(
              'Only changes are for JSON and CSV targets that follow live data, use http, s3, sftp or local, and have no fast path. The first delivery is full'
            ),
          config: deliveryConfigSchema.default({}),
          validation_rules: validationRulesSchema.default([]),
          output_template: outputTemplateSchema.nullable().default(null),
          assets: deliveryAssetsSchema
            .default('none')
            .describe(
              'links is for JSON and CSV targets only, and files only when they also use s3, sftp or local'
            ),
          assets_folder: assetsFolderSchema.default(DEFAULT_ASSETS_FOLDER),
          gdsn: gdsnSettingsSchema.nullable().default(null),
          amazon: amazonSettingsSchema.nullable().default(null),
          merchant: merchantSettingsSchema.nullable().default(null),
          fast_path: fastPathSchema
            .nullable()
            .default(null)
            .describe('For JSON and CSV targets that use http, s3, sftp or local'),
          rollback: rollbackSetupSchema.optional(),
          secret: secret.optional(),
          enabled: z.boolean().default(true),
          live: liveSettingsSchema
            .nullable()
            .default(null)
            .describe(
              'Keeps a target that follows live data up to date by itself. Its criteria are searched as the caller, who has to be a person with workspace-wide record access'
            ),
          recurrence: noRecurrence
        })
      )
      .output(deliveryTargetSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PATCH',
        path: '/workspaces/{workspace}/channels/{channel}/deliveries/{id}',
        description:
          'Fields left out are kept; config is replaced as a whole. A stored secret is kept only while the method and where it is sent stay the same, otherwise it must be given again; null removes it. The caller becomes the owner of the target. Turning automatic updates on, or resuming them, is refused as in create; updates that are on already stay on'
      })
      .input(
        targetParams.extend({
          name: name.optional(),
          method: deliveryMethodSchema.optional(),
          format: deliveryFormatSchema.optional(),
          locale: locale.optional(),
          follows: deliveryFollowsSchema
            .optional()
            .describe(
              'Only for a target that has none yet, and then for good. The target keeps what it holds until its first release'
            ),
          send: deliverySendSchema
            .optional()
            .describe(
              'A target that is sent only changes gets a full delivery next when this is turned on, or when its destination, format, locale, layout or assets change'
            ),
          config: deliveryConfigSchema.optional(),
          validation_rules: validationRulesSchema
            .optional()
            .describe('Replaces all validation rules. Send an empty array to clear them'),
          output_template: outputTemplateSchema
            .nullable()
            .optional()
            .describe('Replaces the template. Send null to send the whole shaped export again'),
          assets: deliveryAssetsSchema
            .optional()
            .describe(
              'links is for JSON and CSV targets only; another format sets it to none. files also needs s3, sftp or local; another method sets it to links'
            ),
          assets_folder: assetsFolderSchema.optional(),
          gdsn: gdsnSettingsSchema.nullable().optional(),
          amazon: amazonSettingsSchema.nullable().optional(),
          merchant: merchantSettingsSchema.nullable().optional(),
          fast_path: fastPathSchema
            .nullable()
            .optional()
            .describe('Replaces the fast path. Send null to turn it off'),
          rollback: rollbackSetupSchema.optional(),
          secret: secret.nullable().optional(),
          enabled: z
            .boolean()
            .optional()
            .describe(
              'False pauses the target and its schedule, and true resumes both. When the schedule was paused as its owner lost access, the caller becomes its owner'
            ),
          live: liveSettingsSchema
            .nullable()
            .optional()
            .describe(
              'Replaces how it is kept up to date by itself, for later runs. Send null to deliver to it by hand only; it keeps what it holds'
            ),
          recurrence: noRecurrence
        })
      )
      .output(deliveryTargetSchema),
    delete: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/channels/{channel}/deliveries/{id}'
      })
      .input(targetParams)
      .output(z.object({ ok: z.boolean() })),
    run: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/channels/{channel}/deliveries/{id}/run',
        description:
          'Queues a live delivery, unless the target follows releases, or sends a ready release of the target’s channel and locale, unless it follows live data. The criteria of the target hold here too. Refused while attributes that the format requires have no source, with their names in missing_sources of the error. Returns the run, which is followed with runs.list'
      })
      .input(
        targetParams.extend({
          release_id: z.string().optional(),
          everything: z
            .boolean()
            .optional()
            .describe(
              'Sends a target that gets only changes a full delivery, for when the receiver has lost track'
            ),
          upload_assets: z
            .boolean()
            .optional()
            .describe(
              'Uploads the files of the assets of all that the target holds again, and sends no data, for when the receiver has lost files. Also for a target that follows releases'
            )
        })
      )
      .output(deliveryRunSchema),
    preview: oc
      .meta(access({ capability: 'schema.edit', session: true }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/channels/{channel}/deliveries/preview',
        description:
          'How many products of the channel the criteria match now, for a target of the locale. Saves nothing.'
      })
      .input(channelParams.extend({ locale: locale.default(''), selection: liveSelectionSchema }))
      .output(
        criteriaMatchSchema.extend({
          total: z.number().int().describe('Products of the entity type that the channel publishes')
        })
      ),
    previewColumn: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/channels/{channel}/column-preview',
        description:
          'What a column with a template would hold, before it is saved, for a few records that the channel sends. Records with a value come first. Only records and values the caller can view are used'
      })
      .input(
        channelParams.extend({
          locale: locale.default(''),
          template: z.string().trim().min(1).max(5000),
          limit: templateLimitSchema.optional()
        })
      )
      .output(z.array(channelFieldSampleSchema).max(FIELD_PREVIEW_RECORDS)),
    deliver: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/channels/{channel}/deliver',
        description:
          'Queues a delivery to every enabled target of the channel that takes live data. Targets that lack a source for an attribute their format requires are left out. Refused while the channel is paused'
      })
      .input(channelParams)
      .output(
        z.object({
          started: z.array(channelRunSchema),
          left_out: z.array(
            z.object({ target_id: z.string(), target: z.string(), reason: leftOutReasonSchema })
          )
        })
      ),
    channelRuns: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/channels/{channel}/runs',
        description: 'The deliveries to all targets of the channel, of every kind, newest first'
      })
      .input(
        channelParams.extend({
          limit: z.coerce.number().int().min(1).max(100).default(25),
          offset: z.coerce.number().int().nonnegative().default(0)
        })
      )
      .output(z.object({ total: z.number().int(), items: z.array(channelRunSchema) })),
    waiting: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/channels/{channel}/waiting',
        description: 'What is sent when the channel is resumed; nothing while it is not paused'
      })
      .input(channelParams)
      .output(channelWaitingSchema),
    responses: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/channels/{channel}/deliveries/{id}/responses',
        description:
          'Reads a response file of the data pool of a gdsn_xml target: a GS1 response or catalogue item confirmations. Rejected items become rejections of the channel. The same file can be sent again'
      })
      .input(targetParams.extend({ file: z.file() }))
      .output(gdsnResponseResultSchema),
    gdsnStatus: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/gdsn',
        description:
          'How the record and the variants below it stand at the data pools they have been sent to'
      })
      .input(workspaceParam.extend({ id: z.string() }))
      .output(z.array(gdsnItemStatusSchema)),
    amazonStatus: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/amazon',
        description: 'How the record and the variants below it are listed on Amazon'
      })
      .input(workspaceParam.extend({ id: z.string() }))
      .output(z.array(amazonItemStatusSchema)),
    merchantStatus: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/merchant',
        description: 'How the record and the variants below it stand in Google Merchant Center'
      })
      .input(workspaceParam.extend({ id: z.string() }))
      .output(z.array(merchantItemStatusSchema)),
    amazonProductTypes: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/channels/{channel}/deliveries/{id}/amazon/product-types',
        description: 'Asks Amazon for product types that match the keywords'
      })
      .input(targetParams.extend({ keywords: z.string().trim().min(1).max(200) }))
      .output(z.array(amazonProductTypeSummarySchema)),
    amazonProductType: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/channels/{channel}/deliveries/{id}/amazon/product-types/{product_type}',
        description: 'The attributes Amazon takes for a product type'
      })
      .input(targetParams.extend({ product_type: z.string().regex(/^[A-Z0-9_]{1,100}$/) }))
      .output(amazonProductTypeSchema),
    runs: {
      list: oc
        .meta(access({ capability: 'data.view' }))
        .route({
          method: 'GET',
          path: '/workspaces/{workspace}/channels/{channel}/deliveries/{id}/runs',
          description: 'Recent deliveries, newest first'
        })
        .input(
          targetParams.extend({
            limit: z.coerce.number().int().min(1).max(200).default(50)
          })
        )
        .output(z.array(deliveryRunSchema)),
      rejections: oc
        .meta(access({ capability: 'data.view' }))
        .route({
          method: 'GET',
          path: '/workspaces/{workspace}/channels/{channel}/deliveries/{id}/runs/{run}/rejections',
          description:
            'Records held back by validation, or that the receiver refused or later disapproved, for callers who can see everything the report covers'
        })
        .input(
          targetParams.extend({
            run: z.string(),
            limit: z.coerce.number().int().min(1).max(100).default(50),
            offset: z.coerce.number().int().nonnegative().default(0)
          })
        )
        .output(
          z.object({
            items: z.array(deliveryRejectionSchema),
            next_offset: z.number().int().nullable()
          })
        ),
      download: oc
        .meta(access({ capability: 'data.view' }))
        .route({
          method: 'GET',
          path: '/workspaces/{workspace}/channels/{channel}/deliveries/{id}/runs/{run}/file',
          description:
            'The file of a delivery by the file method. For callers who can see all the data it holds'
        })
        .input(targetParams.extend({ run: z.string() }))
        .output(z.file())
    }
  }
};
