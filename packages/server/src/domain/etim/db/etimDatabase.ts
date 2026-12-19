import type { EtimCatalog } from '../../categories/taxonomy/parsedTaxonomy';

export type EtimClassFeatureDb = {
  feature_code: string;
  label: string;
  type: 'A' | 'N' | 'L' | 'R';
  unit: { code: string; label: string; abbreviation: string } | null;
  sort_order: number;
  /** The values an alphanumeric feature allows in the class, in order. */
  values: { code: string; label: string }[];
};

/**
 * The features, values and units of an ETIM release, kept with the tree it was imported into. Errors
 * are DatabaseErrors: `foreign` for a tree that does not exist.
 */
export type EtimDatabase = {
  /** Replaces what the tree holds with the catalog of a release. Call within a transaction. */
  replaceCatalog: (workspaceId: string, treeCode: string, catalog: EtimCatalog) => Promise<void>;
  /** The features of a class, in the order the release gives them. */
  getClassFeatures: (
    workspaceId: string,
    treeCode: string,
    classCode: string
  ) => Promise<EtimClassFeatureDb[]>;
};
