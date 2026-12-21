import type { ExternalConnectorManifest } from '@hyllahq/api-types/externalConnectorsContract';
import type { ExternalConnectorConfig } from '../../config';
import type { DatabaseAdapter } from '../../db/database';
import type { PluginConnector } from '../../plugins/connectors';
import { pulledPageSchema } from '../../plugins/pulledPage';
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
  const run = env.run ?? runInSandbox;
  return {
    bundleId: bundle.id,
    config: installation.config,
    connector: {
      code,
      label: bundle.manifest.label,
      pull: async (cursor, context) => {
        let result: Awaited<ReturnType<typeof runInSandbox>>;
        try {
          result = await run(
            {
              source: bundle.source,
              input: { cursor, config: installation.config },
              approvedHosts,
              credential,
              signal: context.signal
            },
            env.config
          );
        } catch (error) {
          if (error instanceof SandboxError && !error.retryable) {
            throw new PermanentJobError(`${connector}: ${error.message}`);
          }
          throw error;
        }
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
  };
};
