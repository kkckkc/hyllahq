export type AssetKind = 'image' | 'video' | 'document';

export type AssetSort = 'recent' | 'largest' | 'used';

export type AssetDb = {
  id: string;
  workspace_id: string;
  kind: AssetKind;
  name: string;
  content_type: string;
  size: number;
  sha256: string;
  /** The name of the file in storage, new for every upload. */
  file_key: string;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  has_thumbnail: boolean;
  /** Trimmed, lower case and sorted. */
  tags: string[];
  source: 'uploaded' | 'external_dam' | 'migrated';
  licence: 'owned' | 'licensed' | 'unknown';
  licence_holder: string | null;
  licence_note: string | null;
  /** The last day of use, as YYYY-MM-DD. */
  expires_at: string | null;
  /** A 64 bit difference hash of an image as 16 hex digits; null for other kinds. */
  phash: string | null;
  /** The asset this one most likely duplicates, until merged or marked as not a duplicate. */
  duplicate_of: string | null;
  duplicate_kind: 'exact' | 'near' | null;
  /** Someone said that this is not a duplicate, so it is not suggested as one again. */
  duplicate_dismissed: boolean;
  created_by: string | null;
  updated_by: string | null;
  created_at: Date;
  updated_at: Date;
};

/** Where an asset linked from a DAM is. Its original is read from there. */
export type AssetDamLinkDb = {
  workspace_id: string;
  asset_id: string;
  /** The full code of the DAM connector */
  connector: string;
  external_id: string;
  /** Changes when the file in the DAM does */
  revision: string;
  /** The tags the DAM gave, to tell them from the ones added here */
  dam_tags: string[];
  synced_at: Date;
  /** No longer in the DAM */
  missing: boolean;
  /** Received from another workspace, whose publications keep it up to date */
  received: boolean;
  /** Why the last synchronisation failed */
  error: string | null;
};

/** An asset as read, with the display name of the user who uploaded it. */
export type AssetRowDb = AssetDb & {
  created_by_name: string | null;
  /** The name of the asset it duplicates. */
  duplicate_of_name: string | null;
  /** How many links to records the asset has. */
  usage_count: number;
  /** Null when the asset is not linked from a DAM */
  dam: AssetDamLinkDb | null;
};

/** The stored fields of an asset as read. */
export const assetOf = ({
  created_by_name: _,
  duplicate_of_name: __,
  usage_count: ___,
  dam: ____,
  ...asset
}: AssetRowDb): AssetDb => asset;

/** What a file of an asset in a locale is for. */
export type LocaleFilePurpose = 'caption' | 'version';

/** The caption of a video or the language version of a document, in one locale. */
export type AssetLocaleFileDb = {
  workspace_id: string;
  id: string;
  asset_id: string;
  purpose: LocaleFilePurpose;
  locale: string;
  /** The name of the uploaded file, which downloads get. */
  name: string;
  /** The name of the file in storage, new for every upload. */
  file_key: string;
  content_type: string;
  size: number;
  sha256: string;
  created_by: string | null;
  created_at: Date;
};

/** The default alt text of an image in one locale. */
export type AssetAltDb = {
  workspace_id: string;
  asset_id: string;
  locale: string;
  text: string;
  updated_by: string | null;
  updated_at: Date;
};

export type AssetFilter = {
  workspaceId: string;
  kind?: AssetKind;
  /** Assets with every one of these tags. */
  tags?: string[];
  /** Part of the name, matched without regard to case. */
  search?: string;
  /** Images without a default alt text in this locale and with a link that has none of its own. */
  missingAltLocale?: string;
  /** Only consider missing alt text on records whose root is in one of these catalogs. */
  missingAltCatalogs?: readonly string[];
  /**
   * Assets expiring within the warning period of `today`, already expired, or with an unknown
   * licence and no expiry that has passed or is near.
   */
  rights?: {
    filter: 'expiring' | 'expired' | 'unknown';
    today: string;
    warnUntil: string;
  };
  /** Assets with no link to a record. */
  unused?: boolean;
  /** Assets that may duplicate another one and have not been dismissed. */
  possibleDuplicates?: boolean;
  sort: AssetSort;
  limit: number;
  offset: number;
};

export type AssetsDatabase = {
  listAssets(filter: AssetFilter): Promise<{ items: AssetRowDb[]; total: number }>;
  getAsset(workspaceId: string, id: string): Promise<AssetRowDb | null>;
  /** The assets among these ids, in no particular order; unknown ids are left out. */
  getAssets(workspaceId: string, ids: readonly string[]): Promise<AssetRowDb[]>;
  createAsset(asset: AssetDb): Promise<void>;
  /** Adds the DAM link of an asset, replacing the one it has. It goes when the asset does. */
  putDamLink(link: AssetDamLinkDb): Promise<void>;
  /** The link of the oldest asset linked to the DAM asset, if any. */
  findDamLink(
    workspaceId: string,
    connector: string,
    externalId: string
  ): Promise<AssetDamLinkDb | null>;
  listDamLinks(workspaceId: string): Promise<AssetDamLinkDb[]>;
  /** Assets whose last day of use is from `from` to `to`, both included, soonest first. */
  listAssetsExpiringBetween(
    workspaceId: string,
    from: string | null,
    to: string
  ): Promise<AssetRowDb[]>;
  /** Saves every field but the workspace and creation, and replaces the tags.
   * A published thumbnail stays available while the file key is the same. */
  updateAsset(asset: AssetDb): Promise<boolean>;
  /** Claims publication of a thumbnail for the current file, in the transaction storing it. */
  markThumbnailAvailable(workspaceId: string, id: string, fileKey: string): Promise<boolean>;
  /** Returns what was deleted, so that its files can be removed too. */
  deleteAsset(workspaceId: string, id: string): Promise<AssetDb | null>;
  /** The locale files of any of the assets, by asset, purpose and locale. */
  listLocaleFiles(workspaceId: string, assetIds: readonly string[]): Promise<AssetLocaleFileDb[]>;
  getLocaleFile(
    workspaceId: string,
    assetId: string,
    purpose: LocaleFilePurpose,
    locale: string
  ): Promise<AssetLocaleFileDb | null>;
  /** Saves the file, replacing the one of the purpose and locale; returns the one replaced. */
  putLocaleFile(file: AssetLocaleFileDb): Promise<AssetLocaleFileDb | null>;
  /** Returns what was deleted, so that its file can be removed too. */
  deleteLocaleFile(
    workspaceId: string,
    assetId: string,
    purpose: LocaleFilePurpose,
    locale: string
  ): Promise<AssetLocaleFileDb | null>;
  /** The default alt texts of any of the assets, by asset and locale. */
  listDefaultAlt(workspaceId: string, assetIds: readonly string[]): Promise<AssetAltDb[]>;
  /** Saves the default alt text of an asset in a locale, replacing the one there. */
  setDefaultAlt(alt: AssetAltDb): Promise<void>;
  deleteDefaultAlt(workspaceId: string, assetId: string, locale: string): Promise<boolean>;
  /** How many assets have no link, and how many may be duplicates, in the whole workspace. */
  countAssets(workspaceId: string): Promise<{ unused: number; possibleDuplicates: number }>;
  /** The asset with the same content, if any, other than `excludeId`; the oldest one. */
  findAssetBySha256(
    workspaceId: string,
    sha256: string,
    excludeId: string | null
  ): Promise<{ id: string; name: string } | null>;
  /** The perceptual hashes of the images of the workspace, other than `excludeId`. */
  listPhashes(
    workspaceId: string,
    excludeId: string | null
  ): Promise<{ id: string; name: string; phash: string }[]>;
  /** Images with no perceptual hash yet, oldest first. */
  listImagesWithoutPhash(workspaceId: string, limit: number): Promise<AssetDb[]>;
  /** Sets the hash and what the asset duplicates, leaving a dismissal as it is. */
  setDuplicateInfo(
    workspaceId: string,
    id: string,
    info: {
      phash: string | null;
      duplicate_of: string | null;
      duplicate_kind: 'exact' | 'near' | null;
    }
  ): Promise<void>;
  /** Marks the asset as not a duplicate and clears what it duplicates. */
  dismissDuplicate(workspaceId: string, id: string): Promise<boolean>;
  /**
   * Deletes those of the assets that have no link, in one transaction, and returns them so
   * that their files can be removed too.
   */
  deleteUnusedAssets(workspaceId: string, ids: readonly string[]): Promise<AssetDb[]>;
  /** The tags in use in the workspace, with how many assets have each, by tag. */
  listTags(workspaceId: string): Promise<{ tag: string; count: number }[]>;
};
