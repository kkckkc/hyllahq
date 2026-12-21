import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  ExternalConnectorBundleDb,
  ExternalConnectorInstallationDb
} from '../../domain/externalConnectors/db/externalConnectorsDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');

const bundle = (overrides: Partial<ExternalConnectorBundleDb> = {}): ExternalConnectorBundleDb => ({
  id: randomUUID(),
  workspace_id: 'default',
  code: 'json',
  version: '1',
  content_hash: randomUUID(),
  manifest: {
    manifest_version: 1,
    code: 'json',
    label: 'JSON',
    version: '1',
    allowed_hosts: ['api.example.com'],
    config_fields: []
  },
  source: 'globalThis.pull = async () => ({});',
  created_at: now,
  ...overrides
});

const installation = (
  bundleId: string,
  overrides: Partial<ExternalConnectorInstallationDb> = {}
): ExternalConnectorInstallationDb => ({
  id: randomUUID(),
  workspace_id: 'default',
  code: 'json',
  bundle_id: bundleId,
  enabled: true,
  approved_hosts: ['api.example.com'],
  config: { baseUrl: 'https://api.example.com' },
  credential_encrypted: null,
  created_at: now,
  updated_at: now,
  ...overrides
});

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`external connectors (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
      await db.workspaces.createWorkspace({ id: 'other', name: 'Other', created_at: now });
    });

    afterEach(() => dispose());

    it('stores bundles by content and lists them without the source', async () => {
      const stored = bundle();
      await db.externalConnectors.insertBundle(stored);

      expect(await db.externalConnectors.getBundle('default', stored.id)).toEqual(stored);
      expect(
        await db.externalConnectors.findBundleByHash('default', 'json', stored.content_hash)
      ).toMatchObject({ id: stored.id });
      const [listed] = await db.externalConnectors.listBundles('default');
      expect(listed).toMatchObject({ id: stored.id, version: '1' });
      expect(listed).not.toHaveProperty('source', stored.source);
      await expect(
        db.externalConnectors.insertBundle(bundle({ content_hash: stored.content_hash }))
      ).rejects.toThrow();
    });

    it('keeps the bundles and installations of a workspace to itself', async () => {
      const stored = bundle();
      await db.externalConnectors.insertBundle(stored);
      await db.externalConnectors.saveInstallation(installation(stored.id));

      expect(await db.externalConnectors.getBundle('other', stored.id)).toBeNull();
      expect(await db.externalConnectors.listBundles('other')).toEqual([]);
      expect(await db.externalConnectors.getInstallation('other', 'json')).toBeNull();
      // An installation cannot pin the bundle of another workspace
      await expect(
        db.externalConnectors.saveInstallation(installation(stored.id, { workspace_id: 'other' }))
      ).rejects.toThrow();
    });

    it('saves an installation again with another bundle, keeping its identity', async () => {
      const first = bundle();
      const second = bundle({ version: '2' });
      await db.externalConnectors.insertBundle(first);
      await db.externalConnectors.insertBundle(second);
      const original = installation(first.id, { credential_encrypted: 'v1:abc' });
      await db.externalConnectors.saveInstallation(original);
      await db.externalConnectors.saveInstallation({
        ...original,
        id: randomUUID(),
        bundle_id: second.id,
        enabled: false,
        updated_at: new Date('2026-01-02T00:00:00.000Z')
      });

      const [saved, ...rest] = await db.externalConnectors.listInstallations('default');
      expect(rest).toEqual([]);
      expect(saved).toMatchObject({
        id: original.id,
        bundle_id: second.id,
        enabled: false,
        approved_hosts: ['api.example.com'],
        credential_encrypted: 'v1:abc',
        created_at: now
      });
      expect(await db.externalConnectors.deleteInstallation('default', 'json')).toBe(true);
      expect(await db.externalConnectors.deleteInstallation('default', 'json')).toBe(false);
    });
  });
}
