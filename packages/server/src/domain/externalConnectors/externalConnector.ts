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
import { decryptSecret, type EncryptionSecret } from '../ai/aiEncryption';
import { PermanentJobError } from '../jobs/jobRetry';
import { runInSandbox, type SandboxRun } from './sandbox/sandboxRunner';
import { SandboxError } from './sandbox/protocol';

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
export const directionsOf = (manifest: ExternalConnectorManifest): readonly ('pull' | 'push')[] =>
  manifest.directions ?? EXTERNAL_CONNECTOR_DEFAULT_DIRECTIONS;

/** The hosts a run may request: approved by the installation and declared by the bundle. */
export const effectiveHosts = (approved: readonly string[], manifest: ExternalConnectorManifest) =>
  approved.filter(host => manifest.allowed_hosts.includes(host));

/**
 * The connector of an installation, as the job runs it. Everything it needs is read from the
 * workspace's own rows: the pinned bundle, the approved hosts, the settings and the credential.
 * Failures that running again would not change are permanent, so the run fails at once.
 */
export const loadExternalConnector = async (
  db: DatabaseAdapter,
  env: ExternalConnectorEnv,
  workspaceId: string,
  connector: string,
  pinnedBundleId: string | undefined
): Promise<{ connector: PluginConnector; config: Record<string, string>; bundleId: string }> => {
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
  const directions = directionsOf(bundle.manifest);
  const run = env.run ?? runInSandbox;
  const batchSize = bundle.manifest.push_batch_size ?? EXTERNAL_CONNECTOR_MAX_PUSH_BATCH;

  /** One invocation of the bundle; failures that running again would not change are permanent. */
  const invoke = async (entry: 'pull' | 'push', input: unknown, signal: AbortSignal) => {
    try {
      return await run(
        {
          source: bundle.source,
          entry,
          input,
          approvedHosts,
          credential,
          signal
        },
        env.config
      );
    } catch (error) {
      if (error instanceof SandboxError && !error.retryable) {
        throw new PermanentJobError(`${connector}: ${error.message}`);
      }
      throw error;
    }
  };

  const pushBatch = async (
    records: ConnectorRecord[],
    signal: AbortSignal
  ): Promise<PushOutcome> => {
    const result = await invoke('push', { records, config: installation.config }, signal);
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
    config: installation.config,
    connector: {
      code,
      label: bundle.manifest.label,
      ...(directions.includes('pull')
        ? {
            pull: async (cursor: unknown, context: ConnectorContext) => {
              const result = await invoke(
                'pull',
                { cursor, config: installation.config },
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
 * Splits records into the batches of the guest: at most `size` records and, as JSON, under the
 * payload limit with room for the settings. A record that is too large alone is a batch of its own.
 */
export const splitForPush = (
  records: readonly ConnectorRecord[],
  size: number,
  maxPayloadBytes: number
): PushBatch[] => {
  const room = Math.floor(maxPayloadBytes * 0.9);
  const batches: PushBatch[] = [];
  let current: ConnectorRecord[] = [];
  let bytes = 0;
  const flush = () => {
    if (current.length > 0) batches.push({ records: current, tooLarge: false });
    current = [];
    bytes = 0;
  };
  for (const record of records) {
    const length = JSON.stringify(record).length + 1;
    if (length > room) {
      flush();
      batches.push({ records: [record], tooLarge: true });
      continue;
    }
    if (current.length >= size || bytes + length > room) flush();
    current.push(record);
    bytes += length;
  }
  flush();
  return batches;
};
