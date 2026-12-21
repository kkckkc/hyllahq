import { createHash, randomUUID } from 'node:crypto';
import { Script } from 'node:vm';
import {
  type ExternalConnectorBundle,
  type ExternalConnectorInstallation,
  externalConnectorsContract
} from '@hyllahq/api-types/externalConnectorsContract';
import { implement, ORPCError } from '@orpc/server';
import type { AppDependencies } from '../../app';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { encryptSecret } from '../ai/aiEncryption';
import type {
  ExternalConnectorBundleDb,
  ExternalConnectorInstallationDb
} from './db/externalConnectorsDatabase';
import { directionsOf, EXTERNAL_PREFIX } from './externalConnector';

type Context = AppDependencies & { event: AuthenticatedEvent };

const base = implement(externalConnectorsContract).$context<Context>().use(enforceAccess);

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

const toBundle = (bundle: Omit<ExternalConnectorBundleDb, 'source'>): ExternalConnectorBundle => ({
  id: bundle.id,
  code: bundle.code,
  version: bundle.version,
  content_hash: bundle.content_hash,
  manifest: bundle.manifest,
  created_at: bundle.created_at.toISOString()
});

const toInstallation = (
  installation: ExternalConnectorInstallationDb,
  bundle: Pick<ExternalConnectorBundleDb, 'version' | 'manifest'>
): ExternalConnectorInstallation => ({
  code: installation.code,
  connector: `${EXTERNAL_PREFIX}${installation.code}`,
  label: bundle.manifest.label,
  directions: [...directionsOf(bundle.manifest)],
  bundle_id: installation.bundle_id,
  bundle_version: bundle.version,
  enabled: installation.enabled,
  approved_hosts: installation.approved_hosts,
  config: installation.config,
  has_credential: installation.credential_encrypted !== null,
  created_at: installation.created_at.toISOString(),
  updated_at: installation.updated_at.toISOString()
});

const listInstallations = async (db: DatabaseAdapter, workspace: string) => {
  const bundles = new Map((await db.externalConnectors.listBundles(workspace)).map(b => [b.id, b]));
  return (await db.externalConnectors.listInstallations(workspace)).flatMap(installation => {
    const bundle = bundles.get(installation.bundle_id);
    return bundle ? [toInstallation(installation, bundle)] : [];
  });
};

const sameHosts = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');

const router = base.router({
  externalConnectors: {
    listBundles: base.externalConnectors.listBundles.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return (await context.db.externalConnectors.listBundles(input.workspace)).map(toBundle);
    }),

    uploadBundle: base.externalConnectors.uploadBundle.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { manifest, source } = input;
      try {
        // Compiles without running it
        new Script(source, { filename: `${manifest.code}.js` });
      } catch (error) {
        throw badRequest(`The bundle is not valid JavaScript: ${(error as Error).message}`);
      }
      const hash = createHash('sha256').update(source).digest('hex');
      const existing = await context.db.externalConnectors.findBundleByHash(
        input.workspace,
        manifest.code,
        hash
      );
      if (existing) return toBundle(existing);
      const bundle: ExternalConnectorBundleDb = {
        id: randomUUID(),
        workspace_id: input.workspace,
        code: manifest.code,
        version: manifest.version,
        content_hash: hash,
        manifest,
        source,
        created_at: new Date()
      };
      await context.db.externalConnectors.insertBundle(bundle);
      return toBundle(bundle);
    }),

    list: base.externalConnectors.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return listInstallations(context.db, input.workspace);
    }),

    install: base.externalConnectors.install.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { db } = context;
      const bundle = found(
        await db.externalConnectors.getBundle(input.workspace, input.bundle_id),
        'Bundle not found'
      );
      if (bundle.code !== input.code) throw badRequest('The bundle is of another connector');
      const { manifest } = bundle;

      const approved = [...new Set(input.approved_hosts)];
      const undeclared = approved.find(host => !manifest.allowed_hosts.includes(host));
      if (undeclared !== undefined) {
        throw badRequest(`The bundle does not declare the host '${undeclared}'`);
      }
      const fields = new Set(manifest.config_fields.map(field => field.key));
      const unknown = Object.keys(input.config).find(key => !fields.has(key));
      if (unknown !== undefined) throw badRequest(`The bundle has no setting '${unknown}'`);
      const missing = manifest.config_fields.find(
        field => field.required && !input.config[field.key]
      );
      if (missing) throw badRequest(`The setting '${missing.label}' is required`);

      const existing = await db.externalConnectors.getInstallation(input.workspace, input.code);
      // A stored credential is only ever sent where it was saved for
      let credential = existing?.credential_encrypted ?? null;
      const moved = existing !== null && !sameHosts(existing.approved_hosts, approved);
      if (typeof input.credential === 'string') {
        const { encryption } = context.config.ai;
        if (!encryption) {
          throw badRequest(
            'The installation cannot store credentials: AI_ENCRYPTION_KEY is not set'
          );
        }
        credential = encryptSecret(input.credential, encryption);
      } else if (input.credential === null) {
        credential = null;
      } else if (moved && credential !== null) {
        throw badRequest('Enter the credential again when changing the approved hosts');
      }

      const now = new Date();
      const installation: ExternalConnectorInstallationDb = {
        id: existing?.id ?? randomUUID(),
        workspace_id: input.workspace,
        code: input.code,
        bundle_id: bundle.id,
        enabled: input.enabled,
        approved_hosts: approved,
        config: input.config,
        credential_encrypted: credential,
        created_at: existing?.created_at ?? now,
        updated_at: now
      };
      await db.externalConnectors.saveInstallation(installation);
      return toInstallation(installation, bundle);
    }),

    setEnabled: base.externalConnectors.setEnabled.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const { db } = context;
      const installation = found(
        await db.externalConnectors.getInstallation(input.workspace, input.code),
        'Connector not found'
      );
      const bundle = found(
        await db.externalConnectors.getBundle(input.workspace, installation.bundle_id),
        'Bundle not found'
      );
      const changed = { ...installation, enabled: input.enabled, updated_at: new Date() };
      await db.externalConnectors.saveInstallation(changed);
      return toInstallation(changed, bundle);
    }),

    remove: base.externalConnectors.remove.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return {
        ok: await context.db.externalConnectors.deleteInstallation(input.workspace, input.code)
      };
    })
  }
});

export const createExternalConnectorsHandler = (deps: AppDependencies) =>
  createOrpcHandler(router, event => ({ ...deps, event: event as AuthenticatedEvent }));
