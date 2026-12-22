import { z } from 'zod';
import {
  EXTERNAL_CONNECTOR_DEFAULT_DIRECTIONS,
  EXTERNAL_CONNECTOR_MAX_PUSH_BATCH,
  type ExternalConnectorManifest,
  type ExternalRuleDeclaration
} from '@hyllahq/api-types/externalConnectorsContract';
import type { ExternalConnectorConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import type {
  ConnectorContext,
  ConnectorRecord,
  PluginConnector,
  PushOutcome
} from '../../plugins/connectors';
import {
  checkClassification,
  checkTags,
  classifyResultSchema,
  describeResultSchema,
  suggestResultSchema,
  tagResultSchema,
  type ReportedUsage
} from '../../plugins/aiOutcome';
import type {
  Classification,
  ClassificationRequest,
  Suggestion,
  SuggestionRequest
} from '../../plugins/aiProviders';
import type { AltRequest, AltText } from '../ai/llmAltWriter';
import type { TaggingRequest, Tagging } from '../ai/llmTagger';
import { ruleResultSchema } from '../../plugins/ruleOutcome';
import { pulledPageSchema } from '../../plugins/pulledPage';
import { outcomeProblem, pushOutcomeSchema } from '../../plugins/pushOutcome';
import {
  checkTranslations,
  guestSegmentOf,
  translateResultSchema
} from '../../plugins/translateOutcome';
import type { ReturnedTranslation, TranslationSegment } from '../../plugins/translationServices';
import { decryptSecret, type EncryptionSecret } from '../ai/aiEncryption';
import { PermanentJobError } from '../jobs/jobRetry';
import { runInSandbox, type SandboxRun } from './sandbox/sandboxRunner';
import { hostDownload, DownloadFailed, type DownloadPolicy } from './sandbox/hostFetch';
import { HostFetchRefused, SandboxError, type SandboxEntry } from './sandbox/protocol';
import type { DamAsset, DamPreview, PluginDam } from '../../plugins/dams';
import { FileNotFoundError } from '../../storage/fileStorage';
import type { SpellChecker } from '../../spellcheck/spellChecker';
import type { NotificationMessage } from '../../plugins/notificationChannels';
import type { ExternalConnectorBundleDb } from './db/externalConnectorsDatabase';

/** Connectors of bundles are run as `sandbox.<code>`; no plugin may have the code `sandbox`. */
export const EXTERNAL_PLUGIN_CODE = 'sandbox';
export const EXTERNAL_PREFIX = `${EXTERNAL_PLUGIN_CODE}.`;

export const isExternalConnector = (code: string) => code.startsWith(EXTERNAL_PREFIX);
export const externalCodeOf = (connector: string) => connector.slice(EXTERNAL_PREFIX.length);

export type ExternalConnectorEnv = {
  config: ExternalConnectorConfig;
  /** Reads the stored credentials. */
  encryption?: EncryptionSecret | undefined;
  /** Replaces the sandbox; for tests. */
  run?: (run: SandboxRun, config: ExternalConnectorConfig) => ReturnType<typeof runInSandbox>;
  /** Replaces the downloads of files the host makes for a guest; for tests. */
  download?: (
    request: { url: string; headers?: Record<string, string> },
    policy: DownloadPolicy
  ) => Promise<ReadableStream<Uint8Array>>;
};

/** How long downloading one file for a guest may take. */
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;

const INTERACTIVE_ENTRIES: ReadonlySet<SandboxEntry> = new Set([
  'suggest',
  'classify',
  'tag',
  'describe',
  'derive',
  'search',
  'get',
  'read',
  'preview'
]);

/** What a bundle can run; manifests stored before push was supported name none. */
export const directionsOf = (
  manifest: ExternalConnectorManifest
): readonly ('pull' | 'push' | 'translate' | 'ai' | 'rule' | 'notify' | 'spellcheck' | 'dam')[] =>
  manifest.directions ?? EXTERNAL_CONNECTOR_DEFAULT_DIRECTIONS;

/** The hosts a run may request: approved by the installation and declared by the bundle. */
export const effectiveHosts = (approved: readonly string[], manifest: ExternalConnectorManifest) =>
  approved.filter(host => manifest.allowed_hosts.includes(host));

type LoadedInstallation = {
  bundle: ExternalConnectorBundleDb;
  config: Record<string, string>;
  /** Downloads a file for the guest: only from the approved hosts, with the credential. */
  download: (
    request: { url: string; headers?: Record<string, string> },
    maxBytes: number,
    signal: AbortSignal
  ) => Promise<ReadableStream<Uint8Array>>;
  /** Runs one entry of the pinned bundle; failures that running again would not change are permanent. */
  invoke: (
    entry: SandboxEntry,
    input: unknown,
    signal: AbortSignal,
    onEmit?: (chunk: string) => void
  ) => ReturnType<typeof runInSandbox>;
};

/**
 * What it takes to run the bundle of an installation. Everything is read from the workspace's own
 * rows: the pinned bundle, the approved hosts, the settings and the credential. Failures that
 * running again would not change are permanent, so the run fails at once.
 */
const loadExternalInstallation = async (
  db: DatabaseAdapter,
  env: ExternalConnectorEnv,
  workspaceId: string,
  connector: string,
  pinnedBundleId: string | undefined
): Promise<LoadedInstallation> => {
  const code = externalCodeOf(connector);
  const installation = await db.externalConnectors.getInstallation(workspaceId, code);
  if (!installation) throw new PermanentJobError(`The connector '${connector}' is not installed`);
  if (!installation.enabled)
    throw new PermanentJobError(`The connector '${connector}' is disabled`);
  // A retry runs the bundle the run started with, also when another has been pinned since
  const bundle = await db.externalConnectors.getBundle(
    workspaceId,
    pinnedBundleId ?? installation.bundle_id
  );
  if (!bundle) throw new PermanentJobError(`The bundle of '${connector}' no longer exists`);

  let credential: string | null = null;
  if (installation.credential_encrypted !== null) {
    if (!env.encryption) {
      throw new PermanentJobError(
        'The installation cannot read stored credentials: AI_ENCRYPTION_KEY is not set'
      );
    }
    try {
      credential = decryptSecret(installation.credential_encrypted, env.encryption);
    } catch {
      throw new PermanentJobError('The stored credential cannot be read');
    }
  }

  const approvedHosts = effectiveHosts(installation.approved_hosts, bundle.manifest);
  const run = env.run ?? runInSandbox;
  return {
    bundle,
    config: installation.config,
    download: (request, maxBytes, signal) =>
      (env.download ?? hostDownload)(request, {
        approvedHosts,
        credential,
        allowPrivateNetworks: env.config.allowPrivateNetworks,
        timeoutMs: DOWNLOAD_TIMEOUT_MS,
        maxBytes,
        signal
      }),
    invoke: async (entry, input, signal, onEmit) => {
      try {
        return await run(
          {
            source: bundle.source,
            entry,
            input,
            workspaceId,
            // Calls someone waits for go before the jobs
            lane: INTERACTIVE_ENTRIES.has(entry) ? 'interactive' : 'background',
            approvedHosts,
            credential,
            signal,
            ...(onEmit ? { onEmit } : {})
          },
          env.config
        );
      } catch (error) {
        if (error instanceof SandboxError && !error.retryable) {
          throw new PermanentJobError(`${connector}: ${error.message}`);
        }
        throw error;
      }
    }
  };
};

/** The connector of an installation, as the job runs it. */
export const loadExternalConnector = async (
  db: DatabaseAdapter,
  env: ExternalConnectorEnv,
  workspaceId: string,
  connector: string,
  pinnedBundleId: string | undefined
): Promise<{ connector: PluginConnector; config: Record<string, string>; bundleId: string }> => {
  const code = externalCodeOf(connector);
  const {
    bundle,
    config: installationConfig,
    invoke: invokeEntry
  } = await loadExternalInstallation(db, env, workspaceId, connector, pinnedBundleId);
  const directions = directionsOf(bundle.manifest);
  const batchSize = bundle.manifest.push_batch_size ?? EXTERNAL_CONNECTOR_MAX_PUSH_BATCH;
  const invoke = (entry: 'pull' | 'push', input: unknown, signal: AbortSignal) =>
    invokeEntry(entry, input, signal);

  const pushBatch = async (
    records: ConnectorRecord[],
    signal: AbortSignal
  ): Promise<PushOutcome> => {
    const result = await invoke('push', { records, config: installationConfig }, signal);
    const outcome = pushOutcomeSchema.safeParse(result.page);
    const problem = outcome.success
      ? outcomeProblem(records, outcome.data)
      : 'it does not have the shape of a result';
    if (!outcome.success || problem !== null) {
      throw new PermanentJobError(`${connector} returned an invalid result: ${problem}`);
    }
    return outcome.data;
  };

  return {
    bundleId: bundle.id,
    config: installationConfig,
    connector: {
      code,
      label: bundle.manifest.label,
      ...(directions.includes('pull')
        ? {
            pull: async (cursor: unknown, context: ConnectorContext) => {
              const result = await invoke(
                'pull',
                { cursor, config: installationConfig },
                context.signal
              );
              const page = pulledPageSchema.safeParse(result.page);
              if (!page.success) {
                throw new PermanentJobError(
                  `${connector} returned an invalid page: ${page.error.issues
                    .slice(0, 3)
                    .map(issue => `${issue.path.join('.')}: ${issue.message}`)
                    .join('; ')}`
                );
              }
              return page.data;
            }
          }
        : {}),
      ...(directions.includes('push')
        ? {
            push: async (records: ConnectorRecord[], context: ConnectorContext) => {
              const results: PushOutcome['results'] = [];
              for (const batch of splitForPush(records, batchSize, env.config.maxPayloadBytes)) {
                context.signal.throwIfAborted();
                if (batch.tooLarge) {
                  results.push({
                    id: batch.records[0]!.id,
                    status: 'error',
                    message: 'The record is too large to send to the connector'
                  });
                } else {
                  results.push(...(await pushBatch(batch.records, context.signal)).results);
                }
              }
              return { results };
            }
          }
        : {})
    }
  };
};

type PushBatch = { records: ConnectorRecord[]; tooLarge: boolean };

/**
 * Splits items into batches of at most `size` that, as JSON, stay under the payload limit with
 * room for the settings. An item that is too large alone is a batch of its own.
 */
const splitByPayload = <T>(
  items: readonly T[],
  size: number,
  maxPayloadBytes: number,
  lengthOf: (item: T) => number
): { items: T[]; tooLarge: boolean }[] => {
  const room = Math.floor(maxPayloadBytes * 0.9);
  const batches: { items: T[]; tooLarge: boolean }[] = [];
  let current: T[] = [];
  let bytes = 0;
  const flush = () => {
    if (current.length > 0) batches.push({ items: current, tooLarge: false });
    current = [];
    bytes = 0;
  };
  for (const item of items) {
    const length = lengthOf(item) + 1;
    if (length > room) {
      flush();
      batches.push({ items: [item], tooLarge: true });
      continue;
    }
    if (current.length >= size || bytes + length > room) flush();
    current.push(item);
    bytes += length;
  }
  flush();
  return batches;
};

/** Splits records into the batches of the guest. */
export const splitForPush = (
  records: readonly ConnectorRecord[],
  size: number,
  maxPayloadBytes: number
): PushBatch[] =>
  splitByPayload(records, size, maxPayloadBytes, record => JSON.stringify(record).length).map(
    ({ items, tooLarge }) => ({ records: items, tooLarge })
  );

/** The segments of a translation job a service translates, as the host gives them. */
export type ExternalTranslationRequest = {
  source_locale: string;
  target_locale: string;
  segments: TranslationSegment[];
};

export type ExternalTranslationService = {
  /** The pinned bundle: pass it back to translate with the same version on a retry */
  bundleId: string;
  label: string;
  translate: (
    request: ExternalTranslationRequest,
    signal: AbortSignal
  ) => Promise<{ translations: ReturnedTranslation[]; errors: Map<string, string> }>;
};

/** The most segments one call of `translate` gets when the manifest does not say. */
const DEFAULT_TRANSLATE_BATCH = 50;

/**
 * The translation service of an installation whose bundle defines `translate`. A result that
 * does not answer for the segments sent fails the run; a segment left out only fails itself.
 */
export const loadExternalTranslationService = async (
  db: DatabaseAdapter,
  env: ExternalConnectorEnv,
  workspaceId: string,
  connector: string,
  pinnedBundleId: string | undefined
): Promise<ExternalTranslationService> => {
  const { bundle, config, invoke } = await loadExternalInstallation(
    db,
    env,
    workspaceId,
    connector,
    pinnedBundleId
  );
  if (!directionsOf(bundle.manifest).includes('translate')) {
    throw new PermanentJobError(`The connector '${connector}' cannot translate`);
  }
  const size = bundle.manifest.translate_batch_size ?? DEFAULT_TRANSLATE_BATCH;
  return {
    bundleId: bundle.id,
    label: bundle.manifest.label,
    translate: async (request, signal) => {
      const translations: ReturnedTranslation[] = [];
      const errors = new Map<string, string>();
      for (const batch of splitForTranslate(request.segments, size, env.config.maxPayloadBytes)) {
        signal.throwIfAborted();
        if (batch.tooLarge) {
          errors.set(batch.segments[0]!.key, 'The value is too large to send to the service');
          continue;
        }
        const result = await invoke(
          'translate',
          {
            source_locale: request.source_locale,
            target_locale: request.target_locale,
            segments: batch.segments.map(guestSegmentOf),
            config
          },
          signal
        );
        const parsed = translateResultSchema.safeParse(result.page);
        const checked = parsed.success ? checkTranslations(batch.segments, parsed.data) : null;
        if (!parsed.success || checked?.problem) {
          throw new PermanentJobError(
            `${connector} returned an invalid result: ${checked?.problem ?? 'it does not have the shape of a result'}`
          );
        }
        translations.push(...checked!.translations);
        for (const [key, message] of checked!.errors) errors.set(key, message);
      }
      return { translations, errors };
    }
  };
};

type TranslateBatch = { segments: TranslationSegment[]; tooLarge: boolean };

/** Like `splitForPush`, for segments. */
export const splitForTranslate = (
  segments: readonly TranslationSegment[],
  size: number,
  maxPayloadBytes: number
): TranslateBatch[] =>
  splitByPayload(
    segments,
    size,
    maxPayloadBytes,
    segment => JSON.stringify(guestSegmentOf(segment)).length
  ).map(({ items, tooLarge }) => ({ segments: items, tooLarge }));

/** What a call of an AI provider used, as the guest reported it; null when it did not. */
export type AiCallRecord = {
  operation: 'suggest' | 'classify' | 'tag' | 'describe';
  model: string;
  usage: ReportedUsage | null;
};

export type ExternalAiHooks = {
  /** Called after each call that returned a valid result, to account for it */
  record?: (call: AiCallRecord) => Promise<void>;
};

export type ExternalAiProvider = {
  bundleId: string;
  label: string;
  suggest?: (
    request: SuggestionRequest,
    signal: AbortSignal,
    onDelta?: (text: string) => void
  ) => Promise<Suggestion>;
  classify?: (request: ClassificationRequest, signal: AbortSignal) => Promise<Classification>;
  tag?: (request: TaggingRequest, signal: AbortSignal) => Promise<Tagging>;
  describe?: (request: AltRequest, signal: AbortSignal) => Promise<AltText>;
};

/** The functions of an `ai` bundle; all of them when its manifest does not name any. */
export const aiOperationsOf = (manifest: ExternalConnectorManifest) =>
  manifest.ai_operations ?? (['suggest', 'classify', 'tag', 'describe'] as const);

/**
 * The AI provider of an installation whose bundle has the direction `ai`. A result that does not
 * have the shape of an answer fails the run permanently, as for the other directions.
 */
export const loadExternalAiProvider = async (
  db: DatabaseAdapter,
  env: ExternalConnectorEnv,
  workspaceId: string,
  connector: string,
  pinnedBundleId: string | undefined,
  hooks: ExternalAiHooks = {}
): Promise<ExternalAiProvider> => {
  const { bundle, config, invoke } = await loadExternalInstallation(
    db,
    env,
    workspaceId,
    connector,
    pinnedBundleId
  );
  if (!directionsOf(bundle.manifest).includes('ai')) {
    throw new PermanentJobError(`The connector '${connector}' is not an AI provider`);
  }
  const operations = new Set<string>(aiOperationsOf(bundle.manifest));

  const call = async <T extends { model: string; usage?: ReportedUsage | undefined }>(
    operation: AiCallRecord['operation'],
    schema: { safeParse: (value: unknown) => { success: boolean; data?: T } },
    request: unknown,
    signal: AbortSignal,
    onEmit?: (chunk: string) => void
  ): Promise<T> => {
    const result = await invoke(operation, { request, config }, signal, onEmit);
    const parsed = schema.safeParse(result.page);
    if (!parsed.success || parsed.data === undefined) {
      throw new PermanentJobError(
        `${connector} returned an invalid result: it does not have the shape of a result`
      );
    }
    await hooks.record?.({
      operation,
      model: parsed.data.model,
      usage: parsed.data.usage ?? null
    });
    return parsed.data;
  };

  return {
    bundleId: bundle.id,
    label: bundle.manifest.label,
    ...(operations.has('suggest')
      ? {
          suggest: async (request, signal, onDelta) => {
            const result = await call<{
              value: unknown;
              model: string;
              input?: unknown;
              usage?: ReportedUsage | undefined;
            }>('suggest', suggestResultSchema, request, signal, onDelta);
            if (result.value === undefined || result.value === null) {
              throw new PermanentJobError(`${connector} gave no value`);
            }
            return {
              value: result.value,
              model: result.model,
              ...(result.input !== undefined ? { input: result.input } : {})
            };
          }
        }
      : {}),
    ...(operations.has('classify')
      ? {
          classify: async (request, signal) => {
            const result = await call('classify', classifyResultSchema, request, signal);
            return {
              ...checkClassification(result, request),
              model: result.model,
              ...(result.input !== undefined ? { input: result.input } : {})
            };
          }
        }
      : {}),
    ...(operations.has('tag')
      ? {
          tag: async (request, signal) => {
            const result = await call('tag', tagResultSchema, request, signal);
            return {
              tags: checkTags(result.tags, request.tags, 10),
              model: result.model,
              input: result.input ?? null
            };
          }
        }
      : {}),
    ...(operations.has('describe')
      ? {
          describe: async (request, signal) => {
            const result = await call('describe', describeResultSchema, request, signal);
            const text = result.text.trim().slice(0, 1000);
            if (text === '') throw new PermanentJobError(`${connector} gave no alt text`);
            return { text, model: result.model, input: result.input ?? null };
          }
        }
      : {})
  };
};

/** Why a rule of a bundle gave no value; the write it ran in goes on without it. */
export type ExternalRuleFailure = {
  code: 'external_failed' | 'external_timeout' | 'external_invalid' | 'external_busy';
  message: string;
};

export type ExternalRuleSet = {
  /** The installation code; rules run as `sandbox.<installation>.<rule>` */
  installation: string;
  bundleId: string;
  rules: ExternalRuleDeclaration[];
  /** The value of the target; `undefined` for none. Never throws: a failure is returned. */
  derive: (
    rule: string,
    values: Record<string, unknown>
  ) => Promise<{ ok: true; value: unknown } | { ok: false; failure: ExternalRuleFailure }>;
};

/**
 * The rules of the enabled installations of a workspace whose pinned bundle has the direction
 * `rule`. A rule runs in a write, so it is given the budget of a rule, no requests and no
 * credential, and a failure is returned, not thrown.
 */
export const loadExternalRules = async (
  db: DatabaseAdapter,
  env: ExternalConnectorEnv,
  workspaceId: string
): Promise<ExternalRuleSet[]> => {
  const installations = (await db.externalConnectors.listInstallations(workspaceId)).filter(
    installation => installation.enabled
  );
  const sets: ExternalRuleSet[] = [];
  for (const installation of installations) {
    const bundle = await db.externalConnectors.getBundle(workspaceId, installation.bundle_id);
    if (!bundle || !directionsOf(bundle.manifest).includes('rule')) continue;
    const run = env.run ?? runInSandbox;
    sets.push({
      installation: installation.code,
      bundleId: bundle.id,
      rules: bundle.manifest.rules ?? [],
      derive: async (rule, values) => {
        try {
          const result = await run(
            {
              source: bundle.source,
              entry: 'derive',
              input: { rule, values, config: installation.config },
              workspaceId,
              lane: 'interactive',
              // A write cannot wait for an executor, and a rule that is skipped is skipped the same way every time
              maxQueueMs: 0,
              approvedHosts: [],
              credential: null,
              budget: {
                cpuMs: env.config.rule.cpuMs,
                wallClockMs: env.config.rule.wallClockMs,
                maxFetches: 0
              }
            },
            env.config
          );
          const parsed = ruleResultSchema.safeParse(result.page);
          if (!parsed.success) {
            return {
              ok: false,
              failure: {
                code: 'external_invalid',
                message: 'The rule did not return an object with a `value`'
              }
            };
          }
          return { ok: true, value: parsed.data.value ?? undefined };
        } catch (error) {
          const kind = error instanceof SandboxError ? error.kind : null;
          return {
            ok: false,
            failure: {
              code:
                kind === 'timeout'
                  ? 'external_timeout'
                  : kind === 'busy'
                    ? 'external_busy'
                    : 'external_failed',
              message: error instanceof Error ? error.message : String(error)
            }
          };
        }
      }
    });
  }
  return sets;
};

/** A channel of an enabled installation, as users choose it: `sandbox.<installation>.<channel>`. */
export type ExternalChannelListing = { code: string; label: string };

/** The channels of the enabled installations of a workspace whose pinned bundle has `notify`. */
export const listExternalChannels = async (
  db: DatabaseAdapter,
  workspaceId: string
): Promise<ExternalChannelListing[]> => {
  const installations = (await db.externalConnectors.listInstallations(workspaceId)).filter(
    installation => installation.enabled
  );
  if (installations.length === 0) return [];
  const bundles = new Map(
    (await db.externalConnectors.listBundles(workspaceId)).map(bundle => [bundle.id, bundle])
  );
  return installations.flatMap(installation => {
    const manifest = bundles.get(installation.bundle_id)?.manifest;
    if (!manifest || !directionsOf(manifest).includes('notify')) return [];
    return (manifest.channels ?? []).map(channel => ({
      code: `${EXTERNAL_PREFIX}${installation.code}.${channel.code}`,
      label: channel.label
    }));
  });
};

/** Splits `sandbox.<installation>.<channel>`; null when it is not shaped like one. */
export const parseExternalChannel = (code: string) => {
  if (!isExternalConnector(code)) return null;
  const [installation, channel, ...rest] = externalCodeOf(code).split('.');
  return installation && channel && rest.length === 0 ? { installation, channel } : null;
};

export type ExternalNotifier = {
  bundleId: string;
  /** Delivers one message; a crash is thrown to be retried, anything else is permanent. */
  deliver: (message: NotificationMessage, signal: AbortSignal) => Promise<void>;
};

/**
 * The notifier of one channel of an installation whose bundle has the direction `notify`. The
 * message carries the same `idempotency_key` on every attempt.
 */
export const loadExternalNotifier = async (
  db: DatabaseAdapter,
  env: ExternalConnectorEnv,
  workspaceId: string,
  channelCode: string,
  pinnedBundleId?: string
): Promise<ExternalNotifier> => {
  const parsed = parseExternalChannel(channelCode);
  if (!parsed) throw new PermanentJobError(`The channel '${channelCode}' is not valid`);
  const connector = `${EXTERNAL_PREFIX}${parsed.installation}`;
  const { bundle, config, invoke } = await loadExternalInstallation(
    db,
    env,
    workspaceId,
    connector,
    pinnedBundleId
  );
  if (
    !directionsOf(bundle.manifest).includes('notify') ||
    !(bundle.manifest.channels ?? []).some(channel => channel.code === parsed.channel)
  ) {
    throw new PermanentJobError(`The notification channel '${channelCode}' is not installed`);
  }
  return {
    bundleId: bundle.id,
    deliver: async (message, signal) => {
      await invoke('notify', { channel: parsed.channel, message, config }, signal);
    }
  };
};

/** The most suggestions kept for a word, and the most misspellings kept for a text. */
const SPELLCHECK_MAX_SUGGESTIONS = 5;
const SPELLCHECK_MAX_ISSUES = 500;

const spellcheckResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('unsupported') }),
  z.object({ status: z.literal('too_long') }),
  z.object({
    status: z.literal('checked'),
    issues: z
      .array(
        z.object({
          offset: z.number().int().min(0),
          length: z.number().int().min(1),
          suggestions: z.array(z.string().max(200)).max(SPELLCHECK_MAX_SUGGESTIONS)
        })
      )
      .max(SPELLCHECK_MAX_ISSUES)
  })
]);

/** The installations of a workspace that can check spelling, as `sandbox.<installation>`. */
export const listExternalSpellCheckers = async (
  db: DatabaseAdapter,
  workspaceId: string
): Promise<{ code: string; label: string }[]> => {
  const installations = (await db.externalConnectors.listInstallations(workspaceId)).filter(
    installation => installation.enabled
  );
  if (installations.length === 0) return [];
  const bundles = new Map(
    (await db.externalConnectors.listBundles(workspaceId)).map(bundle => [bundle.id, bundle])
  );
  return installations.flatMap(installation => {
    const manifest = bundles.get(installation.bundle_id)?.manifest;
    if (!manifest || !directionsOf(manifest).includes('spellcheck')) return [];
    return [{ code: `${EXTERNAL_PREFIX}${installation.code}`, label: manifest.label }];
  });
};

/**
 * The spell checker of an installation whose bundle has the direction `spellcheck`. It throws
 * when the sandbox crashes or is full (the caller tries again later) and when the run fails for
 * good or answers something invalid; neither is ever taken for a text without misspellings.
 */
export const loadExternalSpellChecker = async (
  db: DatabaseAdapter,
  env: ExternalConnectorEnv,
  workspaceId: string,
  connector: string
): Promise<SpellChecker> => {
  const { bundle, config, invoke } = await loadExternalInstallation(
    db,
    env,
    workspaceId,
    connector,
    undefined
  );
  if (!directionsOf(bundle.manifest).includes('spellcheck')) {
    throw new PermanentJobError(`The connector '${connector}' cannot check spelling`);
  }
  return {
    code: connector,
    check: async (text, locale, signal) => {
      if (Buffer.byteLength(text) > env.config.maxPayloadBytes) return { status: 'too_long' };
      const result = await invoke(
        'spellcheck',
        { text, locale, config },
        signal ?? new AbortController().signal
      );
      const parsed = spellcheckResultSchema.safeParse(result.page);
      if (!parsed.success) {
        throw new PermanentJobError(
          `${connector} returned an invalid result: it does not have the shape of a result`
        );
      }
      if (parsed.data.status !== 'checked') return parsed.data;
      const issues = parsed.data.issues.map(issue => {
        if (issue.offset + issue.length > text.length) {
          throw new PermanentJobError(
            `${connector} returned an invalid result: a misspelling is outside the text`
          );
        }
        return {
          word: text.slice(issue.offset, issue.offset + issue.length),
          suggestions: issue.suggestions
        };
      });
      return { status: 'checked', issues };
    }
  };
};

/** Where a guest has the bytes of a file; the host requests it, the guest never sees the bytes. */
const downloadDescriptorSchema = z.object({
  url: z.string().min(1).max(2000),
  headers: z.record(z.string().max(100), z.string().max(2000)).optional(),
  content_type: z.string().max(200).optional(),
  size: z.number().int().nonnegative().optional()
});

const damPageSchema = z.object({
  assets: z.array(z.unknown()).max(500),
  next_cursor: z.string().max(2000).nullish()
});

/** The installations of a workspace that connect a DAM, as `sandbox.<installation>`. */
export const listExternalDams = async (
  db: DatabaseAdapter,
  workspaceId: string
): Promise<{ code: string; label: string; preview: boolean }[]> => {
  const installations = (await db.externalConnectors.listInstallations(workspaceId)).filter(
    installation => installation.enabled
  );
  if (installations.length === 0) return [];
  const bundles = new Map(
    (await db.externalConnectors.listBundles(workspaceId)).map(bundle => [bundle.id, bundle])
  );
  return installations.flatMap(installation => {
    const manifest = bundles.get(installation.bundle_id)?.manifest;
    if (!manifest || !directionsOf(manifest).includes('dam')) return [];
    return [
      {
        code: `${EXTERNAL_PREFIX}${installation.code}`,
        label: manifest.label,
        preview: manifest.dam_preview === true
      }
    ];
  });
};

/**
 * The DAM of an installation whose bundle has the direction `dam`. The guest finds and describes
 * assets; for a file it only says where it is, and the host downloads it. The assets are checked
 * by the caller (the same schema as for plugins); a result that is not the shape of one fails.
 */
export const loadExternalDam = async (
  db: DatabaseAdapter,
  env: ExternalConnectorEnv,
  workspaceId: string,
  connector: string,
  maxFileBytes: number
): Promise<{ dam: PluginDam<unknown>; config: Record<string, string> }> => {
  const { bundle, config, invoke, download } = await loadExternalInstallation(
    db,
    env,
    workspaceId,
    connector,
    undefined
  );
  if (!directionsOf(bundle.manifest).includes('dam')) {
    throw new PermanentJobError(`The connector '${connector}' is not a DAM`);
  }
  const invalid = (reason: string) =>
    new PermanentJobError(`${connector} returned an invalid result: ${reason}`);

  const fileOf = async (entry: 'read' | 'preview', id: string, signal: AbortSignal) => {
    const result = await invoke(entry, { id, config }, signal);
    if (result.page === null || result.page === undefined) return null;
    const descriptor = downloadDescriptorSchema.safeParse(result.page);
    if (!descriptor.success) throw invalid('it is not a download descriptor');
    if (descriptor.data.size !== undefined && descriptor.data.size > maxFileBytes) {
      throw new PermanentJobError(`${connector}: the file is larger than ${maxFileBytes} bytes`);
    }
    try {
      const body = await download(
        {
          url: descriptor.data.url,
          ...(descriptor.data.headers ? { headers: descriptor.data.headers } : {})
        },
        maxFileBytes,
        signal
      );
      return { body, content_type: descriptor.data.content_type };
    } catch (error) {
      if (error instanceof DownloadFailed && error.status === 404) {
        throw new FileNotFoundError(`${connector}:${id}`);
      }
      if (error instanceof HostFetchRefused)
        throw new PermanentJobError(`${connector}: ${error.message}`);
      throw error;
    }
  };

  const dam: PluginDam<unknown> = {
    code: externalCodeOf(connector),
    label: bundle.manifest.label,
    search: async (query, context) => {
      const result = await invoke(
        'search',
        { text: query.text ?? null, cursor: query.cursor ?? null, config },
        context.signal
      );
      const page = damPageSchema.safeParse(result.page);
      if (!page.success) throw invalid('it does not have the shape of a page');
      return {
        assets: page.data.assets as DamAsset[],
        ...(page.data.next_cursor ? { next_cursor: page.data.next_cursor } : {})
      };
    },
    get: async (id, context) => {
      const result = await invoke('get', { id, config }, context.signal);
      return result.page === null || result.page === undefined ? null : (result.page as DamAsset);
    },
    read: async (id, context) => {
      const file = await fileOf('read', id, context.signal);
      if (file === null) throw new FileNotFoundError(`${connector}:${id}`);
      return file.body;
    },
    ...(bundle.manifest.dam_preview === true
      ? {
          preview: async (
            id: string,
            context: { signal: AbortSignal }
          ): Promise<DamPreview | null> => {
            const file = await fileOf('preview', id, context.signal);
            return file === null
              ? null
              : { content_type: file.content_type ?? 'application/octet-stream', body: file.body };
          }
        }
      : {})
  };
  return { dam, config };
};
