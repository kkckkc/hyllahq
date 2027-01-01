import { channelFieldsOf, checkFieldTemplate } from '../channels/channelFieldRules';
import { previewColumn } from '../channels/channelFieldPreview';
import { templatedColumns, templateFields } from './columnTemplate';
import { sendsLinks } from './linkValues';
import { configureRollback } from '../releases/rollbackHistory';
import { randomUUID } from 'node:crypto';
import {
  CHANGES_COLUMNS,
  DEFAULT_ASSETS_FOLDER,
  type DeliveryAssets,
  type DeliveryFormat,
  type DeliveryMethod,
  type ChannelRun,
  DELIVERY_METHODS,
  type DeliveryTarget,
  type LeftOutReason,
  deliveriesContract,
  type FeedFormat,
  isFeedFormat,
  sendsAssetFiles,
  supportsAssetFiles,
  supportsAssets,
  supportsChanges,
  supportsFastPath,
  supportsReleases
} from '@hyllahq/api-types/deliveriesContract';
import { isGoogleFeedName } from '@hyllahq/api-types/googleFeed';
import { isOpenAiFeedName } from '@hyllahq/api-types/openaiFeed';
import { localesAnywhere } from '@hyllahq/api-types/permissions';
import { implement, ORPCError } from '@orpc/server';
import type { AppDependencies } from '../../app';
import { DatabaseError } from '../../db/databaseError';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { recordAudit } from '../audit/auditService';
import { decryptSecret, encryptSecret } from '../ai/aiEncryption';
import { PermanentJobError } from '../jobs/jobRetry';
import { waitingOf } from '../channels/channelPause';
import { startDelivery } from './deliveryJob';
import { reachAtStart } from '../transfers/runAuthority';
import { requireReleaseAccess } from '../releases/releaseAccess';
import { policyApplies } from '../releases/publicationPlan';
import { readFileBytes, runAccess } from '../transfers/transferSupport';
import { isViewable } from '../workspace/recordAccess';
import type { DeliveryTargetDb } from './db/deliveriesDatabase';
import { isBmecatFeedName } from '@hyllahq/api-types/bmecatFeed';
import { hasSetAttributes } from '@hyllahq/api-types/formatAttributes';
import { isGdsnName } from '@hyllahq/api-types/gdsn';
import type { ChannelDb } from '../locales/db/localesDatabase';
import {
  assetsFolderFrom,
  DeliveryConfigError,
  destinationOf,
  needsSecret,
  networkProblem,
  NO_LOCAL_FOLDER_MESSAGE,
  normalizeConfig
} from './deliveryConfig';
import { jsonNameProblem } from './deliveryTemplate';
import { inCurrentNames } from './fieldRenames';
import { missingInRows, missingSourcesOf, missingSourcesRefusal } from './missingSources';
import type { ExportedEntity } from '../variants/flattenExport';
import { layoutOf } from './fastPathPlan';
import { plannedRelease, releaseProblem, takesLiveData } from './deliveryFollows';
import {
  fastPathScheduleName,
  gdsnResponseScheduleName,
  amazonStatusScheduleName,
  syncAmazonStatusSchedule,
  merchantStatusScheduleName,
  syncMerchantStatusSchedule,
  syncFastPathSchedule,
  syncGdsnResponseSchedule
} from './deliveryScheduling';
import { canReadRejections, toApiRun } from './deliveryRunApi';
import {
  applyLive,
  deleteLive,
  liveStateOf,
  lockLive,
  previewLive
} from '../liveDeliveries/liveSettings';
import { requirePublisher } from '../workspacePublications/publicationAccess';
import { describeProductType, loadProductType } from './amazon/amazonSchema';
import { amazonStatusOf } from './amazon/amazonStatus';
import { merchantStatusOf } from './merchant/merchantStatus';
import { amazonSecretSchema, createSpApiClient, type SpApiClient } from './amazon/spApiClient';
import { merchantSecretSchema } from '@hyllahq/api-types/googleMerchant';
import { DeliveryError } from './deliveryErrors';
import { applyGdsnResponse, gdsnStatusOf } from './gdsnResponses';
import { GdsnResponseError, MAX_RESPONSE_BYTES, parseGdsnResponse } from './gdsnResponse';

type Context = AppDependencies & { event: AuthenticatedEvent };

const base = implement(deliveriesContract).$context<Context>().use(enforceAccess);

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

const FEED_NAMES: Record<FeedFormat, { isName: (name: string) => boolean; label: string }> = {
  google_xml: { isName: isGoogleFeedName, label: 'a Google Shopping feed' },
  openai_jsonl: { isName: isOpenAiFeedName, label: 'an OpenAI product feed' },
  bmecat_xml: { isName: isBmecatFeedName, label: 'a BMEcat catalog' }
};

/** Tracking is for files of changes, as their receivers have to take rollback files too. */
const refuseTracking = (target: DeliveryTargetDb, tracked: boolean) => {
  if (tracked && isFeedFormat(target.format)) {
    throw badRequest('A feed can always be rolled back; turn rollback tracking off');
  }
  if (tracked && target.format === 'amazon_listings') {
    throw badRequest('An Amazon delivery cannot be rolled back; turn rollback tracking off');
  }
  if (tracked && target.format === 'google_merchant') {
    throw badRequest(
      'A Merchant Center delivery cannot be rolled back; turn rollback tracking off'
    );
  }
  if (tracked && target.format === 'gdsn_xml') {
    throw badRequest('A GDSN delivery cannot be rolled back; turn rollback tracking off');
  }
};

/** Asks Amazon with the stored credential of a target; what it refuses is the caller's to fix. */
const askAmazon = async <T>(
  context: Context,
  target: DeliveryTargetDb,
  ask: (client: SpApiClient) => Promise<T>
) => {
  const { encryption } = context.config.ai;
  if (target.format !== 'amazon_listings' || target.amazon === null) {
    throw badRequest('Only an Amazon target can be asked');
  }
  if (target.secret_encrypted === null || !encryption) {
    throw badRequest('The stored credential cannot be read');
  }
  try {
    return await ask(
      createSpApiClient({
        settings: target.amazon,
        secret: decryptSecret(target.secret_encrypted, encryption),
        apiUrl: context.config.amazonApiUrl
      })
    );
  } catch (error) {
    if (error instanceof DeliveryError) throw badRequest(error.message);
    throw error;
  }
};

const requireChannel = async (context: Context, workspace: string, code: string) => {
  await requireWorkspace(context.db, workspace);
  return found(await context.db.locales.getChannel(workspace, code), 'Channel not found');
};

/** Locks the channel too, so that it is not paused meanwhile. Call it before locking a target. */
const refusePaused = async (tx: Context['db'], workspace: string, channel: string) => {
  if (await tx.locales.isChannelPaused(workspace, channel)) {
    throw new ORPCError('CONFLICT', { message: 'The channel is paused' });
  }
};

const requireTarget = async (context: Context, workspace: string, channel: string, id: string) => {
  await requireChannel(context, workspace, channel);
  return found(
    await context.db.deliveries.getTarget(workspace, channel, id),
    'Delivery target not found'
  );
};

const toApiTargets = async (
  context: Context,
  targets: DeliveryTargetDb[]
): Promise<DeliveryTarget[]> => {
  const owners = new Map<string, string>();
  for (const id of new Set(targets.map(target => target.owner_user_id))) {
    const user = await context.db.auth.getUser(id);
    owners.set(id, user?.display_name ?? user?.username ?? id);
  }
  const missingIn = new Map<string, ReturnType<typeof missingSourcesOf>>();
  for (const { workspace_id, channel_code } of targets) {
    if (missingIn.has(channel_code)) continue;
    const channel = await context.db.locales.getChannel(workspace_id, channel_code);
    if (channel !== null) missingIn.set(channel_code, missingSourcesOf(context.db, channel));
  }
  return Promise.all(
    targets.map(async target => {
      const [lastRun, lastFastRun] = await Promise.all([
        context.db.deliveries.latestRun(target.id, false),
        context.db.deliveries.latestRun(target.id, true)
      ]);
      return {
        id: target.id,
        workspace: target.workspace_id,
        channel: target.channel_code,
        name: target.name,
        method: target.method,
        format: target.format,
        locale: target.locale,
        follows: target.follows,
        send: target.send,
        config: target.config,
        validation_rules: target.validation_rules,
        output_template: target.output_template,
        assets: target.assets,
        assets_folder: target.assets_folder,
        missing_sources: (await missingIn.get(target.channel_code)?.(target)) ?? [],
        gdsn: target.gdsn,
        amazon: target.amazon,
        merchant: target.merchant,
        fast_path: target.fast_path,
        rollback_enabled: (await context.db.releases.getRollbackState(target.id)) !== null,
        has_secret: target.secret_encrypted !== null,
        enabled: target.enabled,
        live: await liveStateOf(context.db, context.event.context.access!, target.id),
        owner: owners.get(target.owner_user_id) ?? target.owner_user_id,
        last_run: lastRun ? toApiRun(context.event.context.access!, target, lastRun) : null,
        last_fast_run: lastFastRun
          ? toApiRun(context.event.context.access!, target, lastFastRun)
          : null,
        created_at: target.created_at.toISOString(),
        updated_at: target.updated_at.toISOString()
      };
    })
  );
};

type TargetInput = Partial<
  Pick<
    DeliveryTargetDb,
    | 'name'
    | 'method'
    | 'format'
    | 'locale'
    | 'follows'
    | 'send'
    | 'config'
    | 'enabled'
    | 'validation_rules'
    | 'output_template'
    | 'assets'
    | 'assets_folder'
    | 'gdsn'
    | 'amazon'
    | 'merchant'
    | 'fast_path'
  >
> & { secret?: string | null };

/** Refuses settings a GDSN target cannot deliver with. */
const checkGdsn = async (
  context: Context,
  workspace: string,
  channel: ChannelDb,
  method: DeliveryTargetDb['method'],
  gdsn: DeliveryTargetDb['gdsn'],
  template: DeliveryTargetDb['output_template']
) => {
  if (gdsn === null) throw badRequest('A GDSN target needs its GDSN settings');
  const unknown = template?.find(column => !isGdsnName(column.name));
  if (unknown !== undefined) {
    throw badRequest(`${unknown.name} is not an attribute of a GDSN item`);
  }
  const access = context.event.context.access!;
  for (const locale of gdsn.additional_locales) {
    if (!channel.locale_codes.includes(locale)) {
      throw badRequest(`${locale} is not one of the locales of the channel`);
    }
    if (!isViewable(localesAnywhere(access, 'data.view'), locale)) {
      throw new ORPCError('FORBIDDEN', { message: 'You do not have access to this locale' });
    }
  }
  if (gdsn.hierarchy !== null) {
    const { relation_type, quantity_field } = gdsn.hierarchy;
    const type = await context.db.relations.getType(workspace, relation_type);
    if (type === null) throw badRequest('The relation type of the hierarchy was not found');
    const field = type.fields.find(item => item.key === quantity_field);
    if (field?.kind !== 'integer') {
      throw badRequest('The quantity of the hierarchy must be a whole number field of the type');
    }
  }
  if (gdsn.response_path !== null && method !== 'sftp') {
    throw badRequest('Responses are fetched over SFTP only; upload them for other methods');
  }
};

/** Refuses settings an Amazon target cannot deliver with. */
const checkAmazon = (
  amazon: DeliveryTargetDb['amazon'],
  template: DeliveryTargetDb['output_template'],
  secret: string | null | undefined
) => {
  if (amazon === null) throw badRequest('An Amazon target needs its Amazon settings');
  if (template !== null) {
    throw badRequest('The columns of an Amazon target are set for each product type');
  }
  if (typeof secret !== 'string') return;
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(secret);
  } catch {
    // Refused below, without repeating the credential
  }
  if (!amazonSecretSchema.safeParse(parsed).success) {
    throw badRequest('The credential must be JSON with client_secret and refresh_token');
  }
};

/** Refuses settings a Merchant Center target cannot deliver with. */
const checkMerchant = (
  merchant: DeliveryTargetDb['merchant'],
  template: DeliveryTargetDb['output_template'],
  secret: string | null | undefined
) => {
  if (merchant === null) throw badRequest('A Merchant Center target needs its Merchant settings');
  if (!merchant.data_source.startsWith(`accounts/${merchant.merchant_id}/`)) {
    throw badRequest('The data source belongs to another Merchant Center account');
  }
  const unknown = template?.find(column => !isGoogleFeedName(column.name));
  if (unknown !== undefined) {
    throw badRequest(`${unknown.name} is not an attribute of a Google Shopping feed`);
  }
  if (typeof secret !== 'string') return;
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(secret);
  } catch {
    // Refused below, without repeating the credential
  }
  if (!merchantSecretSchema.safeParse(parsed).success) {
    throw badRequest('The credential must be the JSON key of a service account');
  }
};

/** Refuses a fast path the target cannot send. */
const checkFastPath = ({
  method,
  format,
  fast_path,
  output_template,
  amazon
}: DeliveryTargetDb) => {
  if (fast_path === null) return;
  if (!supportsFastPath(method, format)) {
    throw badRequest(
      'Only Amazon targets, and JSON and CSV targets that use http, s3, sftp or local, take a fast path'
    );
  }
  if (amazon !== null) {
    if (fast_path.key_fields.length > 0) {
      throw badRequest('The fast path of an Amazon target takes no key fields');
    }
    const other = fast_path.fields.find(
      field => field !== amazon.price_field && field !== amazon.stock_field
    );
    if (other !== undefined) {
      throw badRequest(`${other} is in the fast path but is not the price or stock of the target`);
    }
  }
  if (output_template === null) return;
  const laidOut = new Set(
    output_template.flatMap(({ source }) => (source.type === 'field' ? [source.field] : []))
  );
  // A template is sent again with the field, but is no way to find a record by it
  const inTemplates = templateFields(output_template);
  const missing =
    fast_path.fields.find(field => !laidOut.has(field) && !inTemplates.has(field)) ??
    fast_path.key_fields.find(field => !laidOut.has(field));
  if (missing !== undefined) {
    throw badRequest(`${missing} is in the fast path but not in the layout of the target`);
  }
};

/** Refuses columns that go by their name in a format that has no names of its own. */
const checkAutomaticColumns = ({ format, output_template }: DeliveryTargetDb) => {
  if (hasSetAttributes(format)) return;
  const column = output_template?.find(({ source }) => source.type === 'automatic');
  if (column !== undefined) {
    throw badRequest(
      `${column.name} has no source, which only formats with attribute names of their own can do without`
    );
  }
};

/**
 * Refuses templates that cannot be read, and rules about a column that has none. A field that the
 * channel does not have is no reason to refuse one, as it can have gone since.
 */
const checkTemplates = async (
  db: Context['db'],
  channel: ChannelDb,
  { output_template, validation_rules }: DeliveryTargetDb
) => {
  const columns = templatedColumns(output_template);
  const ruled = validation_rules.find(
    rule => rule.of === 'column' && !columns.some(({ name }) => name === rule.field)
  );
  if (ruled !== undefined) {
    throw badRequest(`A rule is about ${ruled.field}, which is not a column with a template`);
  }
  if (columns.length === 0) return;
  const fields = await channelFieldsOf(db, channel);
  for (const { name, source } of columns) checkFieldTemplate(name, source.template, fields);
};

/** Refuses columns with a part of a link in a format that has no such thing. */
const checkLinkParts = ({ format, output_template }: DeliveryTargetDb) => {
  const column = output_template?.find(
    ({ source }) => source.type === 'field' && source.part !== undefined
  );
  if (column !== undefined && !sendsLinks(format)) {
    throw badRequest(
      `${column.name} takes a part of a link, which only JSON and CSV files can hold`
    );
  }
};

/** Refuses assets in a format that has no list of them, and renditions of what is not a URL. */
const checkAssets = ({ method, format, assets, output_template }: DeliveryTargetDb) => {
  if (!supportsAssets(format) && assets !== 'none') {
    throw badRequest('Only JSON and CSV files can list the assets of records');
  }
  if (assets === 'files' && !supportsAssetFiles(method, format)) {
    throw badRequest('Files of assets can only be uploaded with the s3, sftp and local methods');
  }
  for (const { name, source } of output_template ?? []) {
    if (source.type !== 'assets') continue;
    if (!supportsAssets(format)) {
      throw badRequest(`${name} takes assets, which only JSON and CSV files can hold`);
    }
    if (source.rendition !== undefined && source.part !== 'url') {
      throw badRequest(`${name} names a rendition, which only goes with the URL of an asset`);
    }
  }
};

/** What a target goes on sending of assets when its method or format can change. */
const assetsKept = (assets: DeliveryAssets, method: DeliveryMethod, format: DeliveryFormat) => {
  if (!supportsAssets(format)) return 'none';
  return assets === 'files' && !supportsAssetFiles(method, format) ? 'links' : assets;
};

/** Refuses to send only changes to a target that cannot take them. */
const checkChanges = ({
  method,
  format,
  follows,
  send,
  fast_path,
  output_template
}: DeliveryTargetDb) => {
  if (send === 'everything') return;
  if (!supportsChanges(method, format)) {
    throw badRequest(
      'Only JSON and CSV targets that use http, s3, sftp or local can be sent only changes'
    );
  }
  if (follows !== 'live') {
    throw badRequest('Only a target that follows live data can be sent only changes');
  }
  if (fast_path !== null) {
    throw badRequest('A target that is sent only changes takes no fast path');
  }
  if (format !== 'csv') return;
  const taken = output_template?.find(
    ({ name, source }) =>
      (CHANGES_COLUMNS as readonly string[]).includes(name) &&
      !(name === 'entity_id' && source.type === 'entity_id')
  );
  if (taken !== undefined) {
    throw badRequest(`${taken.name} is a column that every file with only changes has already`);
  }
};

/**
 * What the target follows, which is chosen once. Formats that cannot be sent releases leave a
 * target that has not chosen yet with live data.
 */
const followsOf = (
  existing: DeliveryTargetDb | null,
  format: DeliveryTargetDb['format'],
  input: TargetInput
): DeliveryTargetDb['follows'] => {
  const chosen = existing?.follows ?? null;
  if (chosen !== null && input.follows != null && input.follows !== chosen) {
    throw badRequest('What a target follows cannot be changed; make another target');
  }
  const follows = chosen ?? input.follows ?? (supportsReleases(format) ? null : 'live');
  if (follows !== 'releases') return follows;
  if (!supportsReleases(format)) {
    throw badRequest('A target of this format sends changes of live data, not releases');
  }
  return follows;
};

const auditChoice = (
  tx: Context['db'],
  event: AuthenticatedEvent,
  existing: DeliveryTargetDb,
  updated: DeliveryTargetDb
) => {
  const logged = ({ follows, send }: DeliveryTargetDb) => ({ follows, send });
  return recordAudit(tx, auditContextOf(event, updated.workspace_id), [
    {
      kind: 'delivery_target',
      targetId: updated.id,
      label: updated.name,
      action: 'update',
      old: logged(existing),
      new: logged(updated)
    }
  ]);
};

/**
 * Checks and logs the choice of what a target follows, and logs whether it is sent only changes. Nothing is sent: a target that follows
 * releases keeps what it holds until the first one.
 */
const decideFollows = async (
  tx: Context['db'],
  event: AuthenticatedEvent,
  existing: DeliveryTargetDb,
  updated: DeliveryTargetDb
) => {
  if (existing.follows === updated.follows) {
    if (existing.send !== updated.send) await auditChoice(tx, event, existing, updated);
    return;
  }
  if (await tx.deliveries.hasActiveRun(existing.id)) {
    throw new ORPCError('CONFLICT', { message: 'A delivery of this target is already underway' });
  }
  const planned = updated.follows === 'live' ? await plannedRelease(tx, existing) : null;
  if (planned !== null) {
    throw new ORPCError('CONFLICT', {
      message: `The target cannot follow live data while ${planned} is to be sent to it`
    });
  }
  await auditChoice(tx, event, existing, updated);
};

/**
 * The target to store: what is given, over what is stored, checked. The caller becomes its owner,
 * so deliveries hold what they can see and no more.
 */
const prepareTarget = async (
  context: Context,
  workspace: string,
  channelCode: string,
  existing: DeliveryTargetDb | null,
  input: TargetInput
): Promise<DeliveryTargetDb> => {
  const channel = await requireChannel(context, workspace, channelCode);
  const access = context.event.context.access!;
  const method = input.method ?? existing?.method;
  if (method === undefined) throw badRequest('A method is required');
  // One that was copied from another installation can still be paused or renamed
  if (input.method === 'local' && context.config.devDeliveryDir === undefined) {
    throw badRequest(NO_LOCAL_FOLDER_MESSAGE);
  }
  const locale = input.locale ?? existing?.locale ?? '';
  if (locale !== '' && !channel.locale_codes.includes(locale)) {
    throw badRequest('The locale is not one of the locales of the channel');
  }
  if (!isViewable(localesAnywhere(access, 'data.view'), locale)) {
    throw new ORPCError('FORBIDDEN', { message: 'You do not have access to this locale' });
  }

  let config: DeliveryTargetDb['config'];
  let assetsFolder: string;
  try {
    assetsFolder = assetsFolderFrom(
      input.assets_folder ?? existing?.assets_folder ?? DEFAULT_ASSETS_FOLDER
    );
    config = normalizeConfig(method, input.config ?? existing?.config ?? {});
  } catch (error) {
    if (error instanceof DeliveryConfigError) throw badRequest(error.message);
    throw error;
  }
  const problem = networkProblem(method, config, context.config.webhooks);
  if (problem !== null) throw badRequest(problem);

  const format = input.format ?? existing?.format ?? 'json';
  if ((format === 'amazon_listings') !== (method === 'amazon')) {
    throw badRequest('The amazon method and the amazon_listings format go together');
  }
  if ((format === 'google_merchant') !== (method === 'google_merchant')) {
    throw badRequest('The google_merchant method and the google_merchant format go together');
  }
  const merchant =
    format === 'google_merchant'
      ? input.merchant === undefined
        ? (existing?.merchant ?? null)
        : input.merchant
      : null;
  const amazon =
    format === 'amazon_listings'
      ? input.amazon === undefined
        ? (existing?.amazon ?? null)
        : input.amazon
      : null;

  // A stored credential is only ever sent where it was saved for
  const sameDestination =
    existing !== null &&
    existing.method === method &&
    destinationOf(existing.method, existing.config, existing.amazon, existing.merchant) ===
      destinationOf(method, config, amazon, merchant);
  let secret = sameDestination ? existing.secret_encrypted : null;
  if (!needsSecret(method)) {
    if (typeof input.secret === 'string') {
      throw badRequest(`The ${method} method takes no credential`);
    }
  } else if (typeof input.secret === 'string') {
    const { encryption } = context.config.ai;
    if (!encryption) {
      throw badRequest('The installation cannot store credentials: AI_ENCRYPTION_KEY is not set');
    }
    secret = encryptSecret(input.secret, encryption);
  } else if (input.secret === null) {
    secret = null;
  } else if (existing?.secret_encrypted != null && !sameDestination) {
    throw badRequest('Enter the credential again when changing the method or where it is sent');
  }
  if (needsSecret(method) && secret === null) {
    throw badRequest(`The ${method} method needs a credential`);
  }

  const outputTemplate =
    input.output_template === undefined
      ? (existing?.output_template ?? null)
      : input.output_template;
  if (isFeedFormat(format) && outputTemplate !== null) {
    const { isName, label } = FEED_NAMES[format];
    const unknown = outputTemplate.find(column => !isName(column.name));
    if (unknown !== undefined) {
      throw badRequest(`${unknown.name} is not an attribute of ${label}`);
    }
  }
  if (format !== 'csv' && outputTemplate !== null) {
    const invalid = jsonNameProblem(outputTemplate);
    if (invalid !== null) throw badRequest(invalid);
  }

  const gdsn =
    format === 'gdsn_xml'
      ? input.gdsn === undefined
        ? (existing?.gdsn ?? null)
        : input.gdsn
      : null;
  if (format === 'amazon_listings') checkAmazon(amazon, outputTemplate, input.secret);
  if (format === 'google_merchant') checkMerchant(merchant, outputTemplate, input.secret);
  if (format === 'gdsn_xml') {
    await checkGdsn(context, workspace, channel, method, gdsn, outputTemplate);
  }

  const follows = followsOf(existing, format, input);
  const now = new Date();
  const prepared: DeliveryTargetDb = {
    id: existing?.id ?? randomUUID(),
    workspace_id: workspace,
    channel_code: channelCode,
    name: input.name ?? existing?.name ?? '',
    method,
    format,
    locale,
    follows,
    send: input.send ?? existing?.send ?? 'everything',
    config,
    validation_rules: input.validation_rules ?? existing?.validation_rules ?? [],
    output_template: outputTemplate,
    assets: input.assets ?? assetsKept(existing?.assets ?? 'none', method, format),
    assets_folder: assetsFolder,
    gdsn,
    amazon,
    merchant,
    fast_path: input.fast_path === undefined ? (existing?.fast_path ?? null) : input.fast_path,
    renamed_fields: existing?.renamed_fields ?? null,
    secret_encrypted: needsSecret(method) ? secret : null,
    enabled: input.enabled ?? existing?.enabled ?? true,
    owner_user_id: context.event.context.user.id,
    reach: reachAtStart(access, 'export'),
    created_at: existing?.created_at ?? now,
    updated_at: now
  };
  checkFastPath(prepared);
  checkAutomaticColumns(prepared);
  checkLinkParts(prepared);
  await checkTemplates(context.db, channel, prepared);
  checkAssets(prepared);
  checkChanges(prepared);
  return prepared;
};

const orNameTaken = async <T>(promise: Promise<T>, name: string): Promise<T> => {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof DatabaseError && error.code === 'unique') {
      throw new ORPCError('CONFLICT', {
        message: `The channel already has a delivery target named ${name}`
      });
    }
    throw error;
  }
};

/** Brings the schedules of the target up to date, once it is saved. */
const syncSchedules = async (context: Context, target: DeliveryTargetDb) => {
  await syncGdsnResponseSchedule(context.db, target);
  await syncAmazonStatusSchedule(context.db, target);
  await syncMerchantStatusSchedule(context.db, target);
  await syncFastPathSchedule(context.db, target);
};

const router = base.router({
  deliveries: {
    list: base.deliveries.list.handler(async ({ input, context }) => {
      await requireChannel(context, input.workspace, input.channel);
      return toApiTargets(
        context,
        await context.db.deliveries.listTargets(input.workspace, input.channel)
      );
    }),

    methods: base.deliveries.methods.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return DELIVERY_METHODS.filter(
        method => method !== 'local' || context.config.devDeliveryDir !== undefined
      );
    }),

    previewColumn: base.deliveries.previewColumn.handler(async ({ input, context }) =>
      previewColumn(
        context.db,
        await requireChannel(context, input.workspace, input.channel),
        input,
        context.event.context.access!,
        context.config.publicAppUrl
      )
    ),

    undecided: base.deliveries.undecided.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const targets = await context.db.deliveries.listUndecidedTargets(input.workspace);
      return targets.map(({ id, channel_code, name, format }) => ({
        id,
        channel: channel_code,
        name,
        format
      }));
    }),

    create: base.deliveries.create.handler(async ({ input, context }) => {
      const { workspace, channel, rollback, live, ...fields } = input;
      if (rollback !== undefined && rollback !== 'off')
        requireReleaseAccess(context.event.context.access!);
      const target = await prepareTarget(context, workspace, channel, null, fields);
      refuseTracking(target, rollback !== undefined && rollback !== 'off');
      await orNameTaken(
        context.db.core.transaction(async tx => {
          await tx.deliveries.createTarget(target);
          await configureRollback(tx, target, rollback);
          await applyLive(tx, context.event, target, null, { live });
        }),
        target.name
      );
      await syncSchedules(context, target);
      const [created] = await toApiTargets(context, [target]);
      return created!;
    }),

    update: base.deliveries.update.handler(async ({ input, context }) => {
      const { workspace, channel, id, rollback, live, ...fields } = input;
      if (rollback !== undefined) requireReleaseAccess(context.event.context.access!);
      const target = await context.db.core.transaction(async tx => {
        const existingLive = await lockLive(tx, id);
        const existing = found(
          await tx.deliveries.getTarget(workspace, channel, id, true),
          'Delivery target not found'
        );
        if (
          (rollback !== undefined || (await tx.releases.getRollbackState(id)) !== null) &&
          (await tx.deliveries.hasActiveRun(id))
        ) {
          throw new ORPCError('CONFLICT', {
            message: 'A delivery of this target is already underway'
          });
        }
        const updated = await prepareTarget(
          { ...context, db: tx },
          workspace,
          channel,
          existing,
          fields
        );
        refuseTracking(
          updated,
          rollback === undefined
            ? (await tx.releases.getRollbackState(id)) !== null
            : rollback !== 'off'
        );
        await decideFollows(tx, context.event, existing, updated);
        const saved = await orNameTaken(tx.deliveries.updateTarget(updated), updated.name);
        if (!saved) throw new ORPCError('NOT_FOUND', { message: 'Delivery target not found' });
        await configureRollback(tx, updated, rollback);
        await applyLive(tx, context.event, updated, existingLive, {
          live,
          enabled: fields.enabled
        });
        // Other fields, rules or access may tell of changes that were passed over
        const baseline = await tx.deliveries.getBaseline(id);
        const startsOver =
          updated.send === 'changes' &&
          (existing.send !== 'changes' || layoutOf(existing) !== layoutOf(updated));
        if (startsOver) await tx.deliveries.deleteBaseline(id);
        else if (baseline !== null) {
          await tx.deliveries.saveBaseline({ ...baseline, position: null });
        }
        return updated;
      });
      await syncSchedules(context, target);
      const [updated] = await toApiTargets(context, [target]);
      return updated!;
    }),

    delete: base.deliveries.delete.handler(async ({ input, context }) => {
      const { workspace, channel, id } = input;
      await context.db.core.transaction(async tx => {
        const live = await lockLive(tx, id);
        found(
          await tx.deliveries.getTarget(workspace, channel, id, true),
          'Delivery target not found'
        );
        if (
          (await tx.releases.getRollbackState(id)) !== null &&
          (await tx.deliveries.hasActiveRun(id))
        ) {
          throw new ORPCError('CONFLICT', {
            message: 'A delivery of this target is already underway'
          });
        }
        if (live !== null) await deleteLive(tx, live, id);
        await tx.deliveries.deleteTarget(workspace, channel, id);
        const responses = await tx.jobs.getScheduleByName(gdsnResponseScheduleName(id));
        if (responses !== null) await tx.jobs.deleteSchedule(responses.id);
        const statuses = await tx.jobs.getScheduleByName(amazonStatusScheduleName(id));
        if (statuses !== null) await tx.jobs.deleteSchedule(statuses.id);
        const merchant = await tx.jobs.getScheduleByName(merchantStatusScheduleName(id));
        if (merchant !== null) await tx.jobs.deleteSchedule(merchant.id);
        const fastPath = await tx.jobs.getScheduleByName(fastPathScheduleName(id));
        if (fastPath !== null) await tx.jobs.deleteSchedule(fastPath.id);
      });
      return { ok: true };
    }),

    run: base.deliveries.run.handler(async ({ input, context }) => {
      const { workspace, channel, id, release_id, everything, upload_assets } = input;
      return context.db.core.transaction(async tx => {
        await refusePaused(tx, workspace, channel);
        const target = found(
          await tx.deliveries.getTarget(workspace, channel, id, true),
          'Delivery target not found'
        );
        if (await tx.deliveries.hasActiveRun(target.id)) {
          throw new ORPCError('CONFLICT', {
            message: 'A delivery of this target is already underway'
          });
        }
        if (upload_assets) {
          if (release_id !== undefined || everything) {
            throw badRequest('Files of assets are uploaded again by themselves');
          }
          if (!sendsAssetFiles(target)) {
            throw badRequest(`${target.name} is not uploaded the files of assets`);
          }
          if ((await tx.listings.listed(id)).length === 0) {
            throw badRequest(`${target.name} holds no records`);
          }
          await tx.deliveries.deleteAssetFiles(id);
          const created = await startDelivery(tx, target, context.event.context.user.id, {
            assets_only: true
          });
          return toApiRun(context.event.context.access!, target, created);
        }
        if (release_id === undefined && !takesLiveData(target)) {
          throw badRequest(`${target.name} follows releases and cannot be sent live data`);
        }
        const place = found(await tx.locales.getChannel(workspace, channel), 'Channel not found');
        const missing = await missingSourcesOf(tx, place)(target);
        if (release_id === undefined && missing.length > 0) {
          throw missingSourcesRefusal(target, missing);
        }
        if (everything) {
          if (release_id !== undefined || target.send !== 'changes') {
            throw badRequest(
              'Only a target that is sent only changes can be sent everything again'
            );
          }
          // Until it has arrived, every delivery is a full one
          await tx.deliveries.deleteBaseline(target.id);
        }
        if (release_id !== undefined) {
          const problem = releaseProblem(target);
          if (problem !== null) throw badRequest(problem);
          requireReleaseAccess(context.event.context.access!);
          const release = found(
            await tx.releases.getSummary(workspace, channel, release_id),
            'Release not found'
          );
          if (release.captured_at === null || release.locale !== target.locale) {
            throw new ORPCError('BAD_REQUEST', {
              message: 'Choose a ready release of the target locale'
            });
          }
          if (
            release.publication !== null ||
            policyApplies(
              await tx.releases.getPolicy(workspace),
              (release.selected_products ?? 0) - (release.excluded_products ?? 0)
            )
          ) {
            throw badRequest('Publish this release through its delivery plan');
          }
          const owner = await runAccess(tx, workspace, target.owner_user_id, {
            reach: target.reach,
            token_grant: null
          }).catch(error => {
            if (error instanceof PermanentJobError) {
              throw new ORPCError('FORBIDDEN', { message: error.message });
            }
            throw error;
          });
          requireReleaseAccess(owner.access);
          if (missing.length > 0) {
            const snapshot = await tx.releases.readSnapshot(
              workspace,
              channel,
              release.locale,
              release_id
            );
            const rows = (JSON.parse(snapshot ?? '[]') as ExportedEntity[]).map(
              inCurrentNames(target)
            );
            const lacking = missingInRows(target, rows, missing);
            if (lacking.length > 0) throw missingSourcesRefusal(target, lacking);
          }
        }
        const created = await startDelivery(tx, target, context.event.context.user.id, {
          release_id
        });
        return toApiRun(context.event.context.access!, target, created);
      });
    }),

    preview: base.deliveries.preview.handler(async ({ input, context }) => {
      const { workspace, locale, selection } = input;
      const channel = await requireChannel(context, workspace, input.channel);
      requirePublisher(context.event.context.access!);
      found(
        await context.db.entities.getEntityType(workspace, selection.entity_type_id),
        'Entity type not found'
      );
      return previewLive(context.db, context.event, channel, locale, selection);
    }),

    deliver: base.deliveries.deliver.handler(async ({ input, context }) => {
      const { workspace, channel } = input;
      const { access, user } = context.event.context;
      const place = await requireChannel(context, workspace, channel);
      return context.db.core.transaction(async tx => {
        await refusePaused(tx, workspace, channel);
        const started: ChannelRun[] = [];
        const missingFor = missingSourcesOf(tx, place);
        const left_out: { target_id: string; target: string; reason: LeftOutReason }[] = [];
        for (const { id, name } of await tx.deliveries.listTargets(workspace, channel)) {
          const target = await tx.deliveries.getTarget(workspace, channel, id, true);
          if (target === null) continue;
          const reason: LeftOutReason | null = !target.enabled
            ? 'disabled'
            : !takesLiveData(target)
              ? 'follows_releases'
              : (await tx.deliveries.hasActiveRun(id))
                ? 'in_progress'
                : (await missingFor(target)).length > 0
                  ? 'missing_sources'
                  : null;
          if (reason !== null) {
            left_out.push({ target_id: id, target: name, reason });
            continue;
          }
          const run = await startDelivery(tx, target, user.id);
          started.push({ ...toApiRun(access!, target, run), target: name });
        }
        return { started, left_out };
      });
    }),

    channelRuns: base.deliveries.channelRuns.handler(async ({ input, context }) => {
      const { workspace, channel, ...page } = input;
      await requireChannel(context, workspace, channel);
      const targets = new Map(
        (await context.db.deliveries.listTargets(workspace, channel)).map(one => [one.id, one])
      );
      const { total, runs } = await context.db.deliveries.listChannelRuns(workspace, channel, page);
      return {
        total,
        items: runs.flatMap(run => {
          const target = targets.get(run.target_id);
          if (target === undefined) return [];
          return [{ ...toApiRun(context.event.context.access!, target, run), target: target.name }];
        })
      };
    }),

    waiting: base.deliveries.waiting.handler(async ({ input, context }) => {
      const { paused } = await requireChannel(context, input.workspace, input.channel);
      if (!paused) return { deliveries: 0, releases: 0, removals: 0 };
      return waitingOf(context.db, input.workspace, input.channel);
    }),

    responses: base.deliveries.responses.handler(async ({ input, context }) => {
      const target = await requireTarget(context, input.workspace, input.channel, input.id);
      if (target.format !== 'gdsn_xml') {
        throw badRequest('Only a GDSN target takes responses');
      }
      if (input.file.size > MAX_RESPONSE_BYTES) {
        throw badRequest(`The file is larger than ${MAX_RESPONSE_BYTES / 1048576} MB`);
      }
      let answers: ReturnType<typeof parseGdsnResponse>;
      try {
        answers = parseGdsnResponse(await input.file.text());
      } catch (error) {
        if (error instanceof GdsnResponseError) throw badRequest(error.message);
        throw error;
      }
      return context.db.core.transaction(tx => applyGdsnResponse(tx, target, answers));
    }),

    gdsnStatus: base.deliveries.gdsnStatus.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      found(await context.db.entities.getEntity(input.workspace, input.id), 'Record not found');
      return gdsnStatusOf(context.db, input.workspace, input.id, context.event.context.access!);
    }),

    amazonStatus: base.deliveries.amazonStatus.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      found(await context.db.entities.getEntity(input.workspace, input.id), 'Record not found');
      return amazonStatusOf(context.db, input.workspace, input.id, context.event.context.access!);
    }),

    merchantStatus: base.deliveries.merchantStatus.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      found(await context.db.entities.getEntity(input.workspace, input.id), 'Record not found');
      return merchantStatusOf(context.db, input.workspace, input.id, context.event.context.access!);
    }),

    amazonProductTypes: base.deliveries.amazonProductTypes.handler(async ({ input, context }) => {
      const target = await requireTarget(context, input.workspace, input.channel, input.id);
      return askAmazon(context, target, client => client.searchProductTypes(input.keywords));
    }),

    amazonProductType: base.deliveries.amazonProductType.handler(async ({ input, context }) => {
      const target = await requireTarget(context, input.workspace, input.channel, input.id);
      return askAmazon(context, target, async client =>
        describeProductType(
          input.product_type,
          await loadProductType(context.db, client, target, input.product_type)
        )
      );
    }),

    runs: {
      list: base.deliveries.runs.list.handler(async ({ input, context }) => {
        const target = await requireTarget(context, input.workspace, input.channel, input.id);
        return (await context.db.deliveries.listRuns(target.id, input.limit)).map(run =>
          toApiRun(context.event.context.access!, target, run)
        );
      }),

      rejections: base.deliveries.runs.rejections.handler(async ({ input, context }) => {
        const { workspace, channel, id, run: runId, limit, offset } = input;
        const target = await requireTarget(context, workspace, channel, id);
        const run = found(
          await context.db.deliveries.getRun(target.id, runId),
          'Delivery not found'
        );
        if (run.finished_at === null || run.rejected_records === 0) {
          return { items: [], next_offset: null };
        }
        if (!canReadRejections(context.event.context.access!, run)) {
          throw new ORPCError('FORBIDDEN', {
            message: 'You cannot see all the data in this report'
          });
        }
        const items = await context.db.deliveries.listRejections(run.id, limit + 1, offset);
        return {
          items: items.slice(0, limit),
          next_offset: items.length > limit ? offset + limit : null
        };
      }),

      download: base.deliveries.runs.download.handler(async ({ input, context }) => {
        const target = await requireTarget(context, input.workspace, input.channel, input.id);
        const run = found(
          await context.db.deliveries.getRun(target.id, input.run),
          'Delivery not found'
        );
        if (run.file_id === null) {
          throw new ORPCError('NOT_FOUND', { message: 'The delivery has no file' });
        }
        if (!toApiRun(context.event.context.access!, target, run).can_download) {
          throw new ORPCError('FORBIDDEN', {
            message: 'You cannot see all the data in this file'
          });
        }
        const file = found(
          await context.db.jobFiles.getFile(input.workspace, run.file_id),
          'The file has been removed'
        );
        return new File([await readFileBytes(context.db, file.id)], file.name, {
          type: file.content_type
        });
      })
    }
  }
});

export const createDeliveriesHandler = (deps: AppDependencies) =>
  createOrpcHandler(router, event => ({ ...deps, event: event as AuthenticatedEvent }));
