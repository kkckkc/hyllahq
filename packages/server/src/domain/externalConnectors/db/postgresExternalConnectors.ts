import type postgres from 'postgres';
import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  ExternalConnectorBundleDb,
  ExternalConnectorInstallationDb,
  ExternalConnectorsDatabase
} from './externalConnectorsDatabase';

export class PostgresExternalConnectorsDatabase
  extends PostgresDatabaseBase
  implements ExternalConnectorsDatabase
{
  private json(value: unknown) {
    return this.sql.json(value as postgres.JSONValue);
  }

  async listBundles(workspaceId: string) {
    return this.sql<Omit<ExternalConnectorBundleDb, 'source'>[]>`
      SELECT id, workspace_id, code, version, content_hash, manifest, created_at
      FROM external_connector_bundle WHERE workspace_id = ${workspaceId}
      ORDER BY code, created_at DESC, id
    `.catch(normalizePostgresError);
  }

  async getBundle(workspaceId: string, id: string) {
    const rows = await this.sql<ExternalConnectorBundleDb[]>`
      SELECT * FROM external_connector_bundle WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async findBundleByHash(workspaceId: string, code: string, contentHash: string) {
    const rows = await this.sql<ExternalConnectorBundleDb[]>`
      SELECT * FROM external_connector_bundle
      WHERE workspace_id = ${workspaceId} AND code = ${code} AND content_hash = ${contentHash}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async insertBundle(bundle: ExternalConnectorBundleDb) {
    await this.sql`
      INSERT INTO external_connector_bundle
        (id, workspace_id, code, version, content_hash, manifest, source, created_at)
      VALUES (${bundle.id}, ${bundle.workspace_id}, ${bundle.code}, ${bundle.version},
        ${bundle.content_hash}, ${this.json(bundle.manifest)}, ${bundle.source},
        ${bundle.created_at})
    `.catch(normalizePostgresError);
  }

  async listInstallations(workspaceId: string) {
    return this.sql<ExternalConnectorInstallationDb[]>`
      SELECT * FROM external_connector_installation
      WHERE workspace_id = ${workspaceId} ORDER BY code
    `.catch(normalizePostgresError);
  }

  async getInstallation(workspaceId: string, code: string) {
    const rows = await this.sql<ExternalConnectorInstallationDb[]>`
      SELECT * FROM external_connector_installation
      WHERE workspace_id = ${workspaceId} AND code = ${code}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async saveInstallation(installation: ExternalConnectorInstallationDb) {
    await this.sql`
      INSERT INTO external_connector_installation
        (id, workspace_id, code, bundle_id, enabled, approved_hosts, config,
         credential_encrypted, created_at, updated_at)
      VALUES (${installation.id}, ${installation.workspace_id}, ${installation.code},
        ${installation.bundle_id}, ${installation.enabled}, ${this.json(installation.approved_hosts)},
        ${this.json(installation.config)}, ${installation.credential_encrypted},
        ${installation.created_at}, ${installation.updated_at})
      ON CONFLICT (workspace_id, code) DO UPDATE SET
        bundle_id = EXCLUDED.bundle_id, enabled = EXCLUDED.enabled,
        approved_hosts = EXCLUDED.approved_hosts, config = EXCLUDED.config,
        credential_encrypted = EXCLUDED.credential_encrypted, updated_at = EXCLUDED.updated_at
    `.catch(normalizePostgresError);
  }

  async deleteInstallation(workspaceId: string, code: string) {
    const rows = await this.sql`
      DELETE FROM external_connector_installation
      WHERE workspace_id = ${workspaceId} AND code = ${code} RETURNING id
    `.catch(normalizePostgresError);
    return rows.length === 1;
  }
}
