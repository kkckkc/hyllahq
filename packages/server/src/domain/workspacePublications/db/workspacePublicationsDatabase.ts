import type { EntityStatus } from '@hyllahq/api-types/entitiesContract';
import type { ModelDocument, ModelItem } from '@hyllahq/api-types/modelTransferContract';
import type {
  PublicationSelection,
  PublicationStatus
} from '@hyllahq/api-types/workspacePublicationsContract';
import type { AssetDamLinkDb, AssetDb, AssetLocaleFileDb } from '../../assets/db/assetsDatabase';
import type { JobRunStatus } from '../../jobs/db/jobsDatabase';

type StoredType = Omit<ModelItem<'entity_types'>, 'asset_roles'> & {
  asset_roles?: ModelItem<'entity_types'>['asset_roles'] | null;
};

/** Before role lists were explicit, null accepted every role included in the publication. */
export const parsePublicationModel = (json: string): ModelDocument => {
  const { entity_types, ...model } = JSON.parse(json) as Omit<ModelDocument, 'entity_types'> & {
    entity_types?: StoredType[];
  };
  if (entity_types === undefined) return model;
  const roles = (model.asset_roles ?? []).map(({ code }) => ({ role: code, kinds: null }));
  return {
    ...model,
    entity_types: entity_types.map(({ asset_roles, ...type }) =>
      asset_roles === undefined ? type : { ...type, asset_roles: asset_roles ?? roles }
    )
  };
};

export type WorkspacePublicationDb = {
  id: string;
  /** The workspace that publishes. */
  workspace_id: string;
  target_workspace_id: string;
  name: string;
  selections: PublicationSelection[];
  excluded_ids: string[];
  /** Whether records that stop matching are withdrawn, instead of left as last received. */
  withdraw_unmatched: boolean;
  status: PublicationStatus;
  auto_apply: boolean;
  created_by: string;
  accepted_by: string | null;
  mappings: PublicationMappingsDb;
  created_at: Date;
  updated_at: Date;
};

export type CodeMapping = { source: string; target: string };

/** The mappings of a receiving workspace. */
export type PublicationMappingsDb = {
  category_trees: (CodeMapping & {
    /** Categories the target has had, so that one removed here is not created again. */
    known_categories: string[];
  })[];
  channels: CodeMapping[];
  catalogs: CodeMapping[];
};

export const parseMappings = (json: string): PublicationMappingsDb => ({
  category_trees: [],
  channels: [],
  catalogs: [],
  ...(JSON.parse(json) as Partial<PublicationMappingsDb>)
});

export type NewVersionDb = {
  publication_id: string;
  number: number;
  created_by: string;
  token_id: string | null;
  created_at: Date;
  capture_run_id: string;
};

/** A version without its model, with how its jobs are doing. */
export type PublicationVersionDb = NewVersionDb & {
  captured_at: Date | null;
  notes: string[];
  selected_records: number | null;
  referenced_records: number | null;
  asset_count: number | null;
  apply_run_id: string | null;
  apply_token_id: string | null;
  applied_at: Date | null;
  capture_status: JobRunStatus | null;
  capture_error: string | null;
  apply_status: JobRunStatus | null;
  apply_error: string | null;
  apply_failed: number | null;
};

export type ItemRole = 'selected' | 'dependency';

/** A link from a record to an asset, by the role code and the asset's id upstream. */
export type PublishedLink = { asset: string; role: string; alt: Record<string, string> };

/** A link of a record above that a record hides. */
export type PublishedHidden = { record: string; asset: string; role: string };

export type PublishedLocaleFile = Pick<
  AssetLocaleFileDb,
  'purpose' | 'locale' | 'file_key' | 'content_type' | 'size' | 'sha256'
> & {
  /** Missing in what was published before names were kept */
  name?: string;
};

/** An asset as published. Its files stay in the storage of the publishing workspace. */
export type PublishedAsset = Pick<
  AssetDb,
  | 'name'
  | 'kind'
  | 'content_type'
  | 'size'
  | 'sha256'
  | 'file_key'
  | 'width'
  | 'height'
  | 'duration_ms'
  | 'has_thumbnail'
  | 'phash'
  | 'source'
  | 'tags'
  | 'licence'
  | 'licence_holder'
  | 'licence_note'
  | 'expires_at'
> & {
  locale_files: PublishedLocaleFile[];
  /** The default alt text by locale; left out when there is none */
  alt?: Record<string, string>;
  /** Set when the asset is linked from a DAM, where the original then is */
  dam?: Pick<AssetDamLinkDb, 'connector' | 'external_id' | 'revision' | 'missing'>;
};

export type PublicationAssetDb = { ordinal: number; source_id: string; data: PublishedAsset };

export type PublishedPlacement = { tree: string; category: string };

/** A relation from the record to another published one. */
export type PublishedRelation = {
  id: string;
  type: string;
  target: string;
  data: Record<string, number | string | boolean>;
  sort_order: number;
};

/** What was received of a relation, and the relation here it became. */
export type ReceivedRelation = PublishedRelation & { local_id: string };

/** A placement received, and the category here it became. */
export type ReceivedPlacement = PublishedPlacement & { local_id: string };

export type PublishedCategory = {
  code: string;
  parent: string | null;
  label: string;
  sort_order: number;
};

/** What a version has content for, which the receiving workspace can map to its own. */
export type PublishedOffer = {
  /** With the categories that records are placed in and those above them, parents first. */
  category_trees: { code: string; label: string; categories: PublishedCategory[] }[];
  channels: { code: string; label: string }[];
  catalogs: { code: string; label: string }[];
};

/** A record as published: everything is named by code, and records by their id upstream. */
export type PublishedRecord = {
  entity_type: string;
  family: string;
  /** Of a root; a variant has that of its root. */
  variant_definition: string | null;
  parent: string | null;
  axis_values: Record<string, unknown>;
  /** A catalog or channel is named only by a value that is for one. */
  values: {
    attribute: string;
    locale: string;
    catalog?: string;
    channel?: string;
    value: unknown;
  }[];
  identifiers: { system: string; id: string }[];
  /** Left out when there are none, so that the record hashes as it did without assets. */
  links?: PublishedLink[];
  hidden?: PublishedHidden[];
  placements?: PublishedPlacement[];
  relations?: PublishedRelation[];
};

export type PublicationItemDb = {
  ordinal: number;
  source_id: string;
  role: ItemRole;
  hash: string;
  data: PublishedRecord;
};

export type VersionCapture = {
  captured_at: Date;
  model: ModelDocument;
  notes: string[];
  selected_records: number;
  referenced_records: number;
  asset_count: number;
  offer: PublishedOffer;
  /** Records that stopped matching and stay in the receiving workspace as last received. */
  kept_ids: string[];
  /** Of everything it publishes, to tell whether a later one is any different. */
  content_hash?: string;
};

export type ReceivedRecordDb = {
  workspace_id: string;
  source_workspace_id: string;
  source_id: string;
  entity_id: string;
  role: ItemRole;
  hash: string | null;
  withdrawn_at: Date | null;
  /** What the record was before its withdrawal archived it; null when that changed nothing. */
  status_before: EntityStatus | null;
  detached: boolean;
  /** The local structure last set by this publication; a null family means it is locally owned. */
  received_family_id: string | null;
  received_parent_id: string | null;
  /** The links and hides last applied; null before there are any. */
  links: ReceivedLinks | null;
  relations: ReceivedRelation[] | null;
  placements: ReceivedPlacement[] | null;
};

export type ReceivedLinks = { links: PublishedLink[]; hidden: PublishedHidden[] };

/** What was last received of an asset, to tell what has been changed here since. */
export type ReceivedAssetState = Pick<
  PublishedAsset,
  'sha256' | 'name' | 'tags' | 'licence' | 'licence_holder' | 'licence_note' | 'expires_at'
> & {
  /** The sha256 of each caption and language version, by `purpose|locale`. */
  locale_files: Record<string, string>;
  /** The default alt text received by locale; left out when there was none */
  alt?: Record<string, string>;
};

export type ReceivedAssetDb = {
  workspace_id: string;
  source_workspace_id: string;
  source_id: string;
  asset_id: string;
  state: ReceivedAssetState;
  /** Merged into another asset, which keeps its own file and details. */
  detached: boolean;
};

/** Publications between workspaces. No method opens a transaction. */
export type WorkspacePublicationsDatabase = {
  listBySource(workspaceId: string): Promise<WorkspacePublicationDb[]>;
  listByTarget(workspaceId: string): Promise<WorkspacePublicationDb[]>;
  getPublication(id: string): Promise<WorkspacePublicationDb | null>;
  /** Reads a publication and locks it until the calling transaction ends. */
  getPublicationForUpdate(id: string): Promise<WorkspacePublicationDb | null>;
  /** Throws a `unique` DatabaseError when the workspace already publishes to the target. */
  createPublication(publication: WorkspacePublicationDb): Promise<void>;
  /** Saves all but the two workspaces and the creation. */
  updatePublication(publication: WorkspacePublicationDb): Promise<boolean>;
  deletePublication(id: string): Promise<boolean>;

  createVersion(version: NewVersionDb): Promise<void>;
  /** Newest first. */
  listVersions(publicationId: string, limit: number): Promise<PublicationVersionDb[]>;
  getVersion(publicationId: string, number: number): Promise<PublicationVersionDb | null>;
  getModel(publicationId: string, number: number): Promise<ModelDocument | null>;
  /** The hash of what a captured version holds; null for one made before there were any. */
  getContentHash(publicationId: string, number: number): Promise<string | null>;
  getOffer(publicationId: string, number: number): Promise<PublishedOffer | null>;
  /** The number of the newest version that was applied. */
  appliedVersion(publicationId: string): Promise<number | null>;
  /** The newest version that was captured. */
  capturedVersion(publicationId: string): Promise<number | null>;
  /** The newest version that applying was asked for. */
  requestedVersion(publicationId: string): Promise<number | null>;
  insertItems(
    publicationId: string,
    number: number,
    items: readonly PublicationItemDb[]
  ): Promise<void>;
  /** Completes the version, once. */
  completeCapture(publicationId: string, number: number, capture: VersionCapture): Promise<boolean>;
  setApplyRun(
    publicationId: string,
    number: number,
    run: { run_id: string; token_id: string | null }
  ): Promise<void>;
  markApplied(publicationId: string, number: number, at: Date): Promise<void>;
  /** In order, after the given one. */
  listItems(
    publicationId: string,
    number: number,
    afterOrdinal: number,
    limit: number
  ): Promise<PublicationItemDb[]>;
  listItemIds(
    publicationId: string,
    number: number
  ): Promise<Pick<PublicationItemDb, 'source_id' | 'role' | 'hash'>[]>;
  /** The records a version leaves as they were last received. */
  getKeptIds(publicationId: string, number: number): Promise<string[]>;
  insertAssets(
    publicationId: string,
    number: number,
    assets: readonly PublicationAssetDb[]
  ): Promise<void>;
  /** In order, after the given one. */
  listAssets(
    publicationId: string,
    number: number,
    afterOrdinal: number,
    limit: number
  ): Promise<PublicationAssetDb[]>;
  /** Forgets the records and assets of the versions before this one. */
  deleteItemsBefore(publicationId: string, number: number): Promise<void>;

  /** What a workspace received from another, by upstream id. */
  listReceived(workspaceId: string, sourceWorkspaceId: string): Promise<ReceivedRecordDb[]>;
  getReceived(
    workspaceId: string,
    sourceWorkspaceId: string,
    sourceId: string
  ): Promise<ReceivedRecordDb | null>;
  putReceived(record: ReceivedRecordDb): Promise<void>;
  /** Has every record received from the workspace applied again by the next version. */
  clearReceivedHashes(workspaceId: string, sourceWorkspaceId: string): Promise<void>;
  /**
   * Points what was received as one record at another, for when the two are merged. Where the other
   * already receives a record of the same workspace, what moves no longer updates it.
   */
  moveReceived(workspaceId: string, from: string, to: string): Promise<void>;

  getReceivedAsset(
    workspaceId: string,
    sourceWorkspaceId: string,
    sourceId: string
  ): Promise<ReceivedAssetDb | null>;
  putReceivedAsset(asset: ReceivedAssetDb): Promise<void>;
  /** Points what was received as one asset at another, detached, for when the two are merged. */
  moveReceivedAsset(workspaceId: string, from: string, to: string): Promise<void>;
};

export const versionColumns = `v.publication_id, v.number, v.created_by, v.token_id, v.created_at,
  v.capture_run_id, v.captured_at, v.notes, v.selected_records, v.referenced_records,
  v.asset_count, v.apply_run_id, v.apply_token_id, v.applied_at, c.status AS capture_status,
  c.error AS capture_error, a.status AS apply_status, a.error AS apply_error,
  a.progress_failed AS apply_failed`;
export const versionTables = `workspace_publication_version v
  LEFT JOIN job_run c ON c.id = v.capture_run_id
  LEFT JOIN job_run a ON a.id = v.apply_run_id`;
