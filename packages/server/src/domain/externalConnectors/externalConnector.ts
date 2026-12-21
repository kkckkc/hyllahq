import {
  EXTERNAL_CONNECTOR_DEFAULT_DIRECTIONS,
  EXTERNAL_CONNECTOR_MAX_PUSH_BATCH,
  type ExternalConnectorManifest
} from '@hyllahq/api-types/externalConnectorsContract';
import type { ExternalConnectorConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import type {
  ConnectorContext,
  ConnectorRecord,
  PluginConnector,
  PushOutcome
} from '../../plugins/connectors';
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
import { SandboxError, type SandboxEntry } from './sandbox/protocol';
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
};

/** What a bundle can run; manifests stored before push was supported name none. */
export const directionsOf = (
  manifest: ExternalConnectorManifest
): readonly ('pull' | 'push' | 'translate')[] =>
  manifest.directions ?? EXTERNAL_CONNECTOR_DEFAULT_DIRECTIONS;

/** The hosts a run may request: approved by the installation and declared by the bundle. */
export const effectiveHosts = (approved: readonly string[], manifest: ExternalConnectorManifest) =>
  approved.filter(host => manifest.allowed_hosts.includes(host));

type LoadedInstallation = {
  bundle: ExternalConnectorBundleDb;
  config: Record<string, string>;
  /** Runs one entry of the pinned bundle; failures that running again would not change are permanent. */
  invoke: (
    entry: SandboxEntry,
    input: unknown,
    signal: AbortSignal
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
    invoke: async (entry, input, signal) => {
      try {
        return await run(
          { source: bundle.source, entry, input, approvedHosts, credential, signal },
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
