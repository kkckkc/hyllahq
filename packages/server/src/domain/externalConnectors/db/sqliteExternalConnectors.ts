import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  ExternalConnectorBundleDb,
  ExternalConnectorInstallationDb,
  ExternalConnectorsDatabase
} from './externalConnectorsDatabase';

const mapBundle = (row: Record<string, unknown>) =>
  ({
    ...row,
    manifest: JSON.parse(row['manifest'] as string),
    created_at: new Date(row['created_at'] as string)
  }) as ExternalConnectorBundleDb;

const mapInstallation = (row: Record<string, unknown>): ExternalConnectorInstallationDb => ({
  ...(row as ExternalConnectorInstallationDb),
  enabled: row['enabled'] === 1,
  approved_hosts: JSON.parse(row['approved_hosts'] as string),
  config: JSON.parse(row['config'] as string),
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

const withoutSource = ({ source: _source, ...bundle }: ExternalConnectorBundleDb) => bundle;

export class SqliteExternalConnectorsDatabase
  extends SqliteDatabaseBase
  implements ExternalConnectorsDatabase
{
  async listBundles(workspaceId: string) {
    return this.all(
      `SELECT id, workspace_id, code, version, content_hash, manifest, '' AS source, created_at
       FROM external_connector_bundle WHERE workspace_id = ? ORDER BY code, created_at DESC, id`,
      [workspaceId],
      row => withoutSource(mapBundle(row))
    );
  }

  async getBundle(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM external_connector_bundle WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      mapBundle
    );
  }

  async findBundleByHash(workspaceId: string, code: string, contentHash: string) {
    return this.get(
      `SELECT * FROM external_connector_bundle
       WHERE workspace_id = ? AND code = ? AND content_hash = ?`,
      [workspaceId, code, contentHash],
      mapBundle
    );
  }

  async insertBundle(bundle: ExternalConnectorBundleDb) {
    this.run(
      `INSERT INTO external_connector_bundle
         (id, workspace_id, code, version, content_hash, manifest, source, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        bundle.id,
        bundle.workspace_id,
        bundle.code,
        bundle.version,
        bundle.content_hash,
        JSON.stringify(bundle.manifest),
        bundle.source,
        bundle.created_at.toISOString()
      ]
    );
  }

  async listInstallations(workspaceId: string) {
    return this.all(
      'SELECT * FROM external_connector_installation WHERE workspace_id = ? ORDER BY code',
      [workspaceId],
      mapInstallation
    );
  }

  async getInstallation(workspaceId: string, code: string) {
    return this.get(
      'SELECT * FROM external_connector_installation WHERE workspace_id = ? AND code = ?',
      [workspaceId, code],
      mapInstallation
    );
  }

  async saveInstallation(installation: ExternalConnectorInstallationDb) {
    this.run(
      `INSERT INTO external_connector_installation
         (id, workspace_id, code, bundle_id, enabled, approved_hosts, config,
          credential_encrypted, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (workspace_id, code) DO UPDATE SET
         bundle_id = excluded.bundle_id, enabled = excluded.enabled,
         approved_hosts = excluded.approved_hosts, config = excluded.config,
         credential_encrypted = excluded.credential_encrypted, updated_at = excluded.updated_at`,
      [
        installation.id,
        installation.workspace_id,
        installation.code,
        installation.bundle_id,
        installation.enabled ? 1 : 0,
        JSON.stringify(installation.approved_hosts),
        JSON.stringify(installation.config),
        installation.credential_encrypted,
        installation.created_at.toISOString(),
        installation.updated_at.toISOString()
      ]
    );
  }

  async deleteInstallation(workspaceId: string, code: string) {
    return (
      this.run('DELETE FROM external_connector_installation WHERE workspace_id = ? AND code = ?', [
        workspaceId,
        code
      ]).changes === 1
    );
  }
}
