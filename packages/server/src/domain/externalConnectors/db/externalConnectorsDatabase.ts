import type { ExternalConnectorManifest } from '@hyllahq/api-types/externalConnectorsContract';

export type ExternalConnectorBundleDb = {
  id: string;
  workspace_id: string;
  code: string;
  version: string;
  /** SHA-256 of the source. A bundle never changes after it is stored. */
  content_hash: string;
  manifest: ExternalConnectorManifest;
  source: string;
  created_at: Date;
};

export type ExternalConnectorInstallationDb = {
  id: string;
  workspace_id: string;
  code: string;
  /** The pinned bundle, of the same workspace. */
  bundle_id: string;
  enabled: boolean;
  approved_hosts: string[];
  config: Record<string, string>;
  /** Encrypted; never returned by the API. */
  credential_encrypted: string | null;
  created_at: Date;
  updated_at: Date;
};

export type ExternalConnectorsDatabase = {
  /** Without the source. */
  listBundles(workspaceId: string): Promise<Omit<ExternalConnectorBundleDb, 'source'>[]>;
  getBundle(workspaceId: string, id: string): Promise<ExternalConnectorBundleDb | null>;
  findBundleByHash(
    workspaceId: string,
    code: string,
    contentHash: string
  ): Promise<ExternalConnectorBundleDb | null>;
  insertBundle(bundle: ExternalConnectorBundleDb): Promise<void>;
  listInstallations(workspaceId: string): Promise<ExternalConnectorInstallationDb[]>;
  getInstallation(
    workspaceId: string,
    code: string
  ): Promise<ExternalConnectorInstallationDb | null>;
  /** Creates the installation or changes everything but its id and creation time. */
  saveInstallation(installation: ExternalConnectorInstallationDb): Promise<void>;
  deleteInstallation(workspaceId: string, code: string): Promise<boolean>;
};
