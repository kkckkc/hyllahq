import type { DatabaseAdapter } from '../../db/database';
import { directionsOf, EXTERNAL_PREFIX } from '../externalConnectors/externalConnector';

export type ExternalTranslationInstallation = {
  /** `sandbox.` and the code of the installation */
  code: string;
  label: string;
  /** The bundle pinned now; a job keeps running the one it started with */
  bundleId: string;
};

/** The enabled installations of the workspace whose pinned bundle defines `translate`. */
export const listExternalTranslationServices = async (
  db: DatabaseAdapter,
  workspace: string
): Promise<ExternalTranslationInstallation[]> => {
  const installations = (await db.externalConnectors.listInstallations(workspace)).filter(
    installation => installation.enabled
  );
  if (installations.length === 0) return [];
  const bundles = new Map((await db.externalConnectors.listBundles(workspace)).map(b => [b.id, b]));
  return installations.flatMap(installation => {
    const bundle = bundles.get(installation.bundle_id);
    return bundle && directionsOf(bundle.manifest).includes('translate')
      ? [
          {
            code: `${EXTERNAL_PREFIX}${installation.code}`,
            label: bundle.manifest.label,
            bundleId: bundle.id
          }
        ]
      : [];
  });
};

export const findExternalTranslationService = async (
  db: DatabaseAdapter,
  workspace: string,
  code: string
) => (await listExternalTranslationServices(db, workspace)).find(found => found.code === code);
