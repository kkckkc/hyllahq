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
  created_by: string | null;
  updated_by: string | null;
  created_at: Date;
  updated_at: Date;
};

/** An asset as read, with the display name of the user who uploaded it. */
export type AssetRowDb = AssetDb & {
  created_by_name: string | null;
  /** How many links to records the asset has. */
  usage_count: number;
};

/** What a file of an asset in a locale is for. */
export type LocaleFilePurpose = 'caption' | 'version';

/** The caption of a video or the language version of a document, in one locale. */
export type AssetLocaleFileDb = {
  workspace_id: string;
  id: string;
  asset_id: string;
  purpose: LocaleFilePurpose;
  locale: string;
  /** The name of the file in storage, new for every upload. */
  file_key: string;
  content_type: string;
  size: number;
  sha256: string;
  created_by: string | null;
  created_at: Date;
};

export type AssetFilter = {
  workspaceId: string;
  kind?: AssetKind;
  /** Assets with every one of these tags. */
  tags?: string[];
  /** Part of the name, matched without regard to case. */
  search?: string;
  /** Assets with an image link that has no alt text in this locale. */
  missingAltLocale?: string;
  /**
   * Assets expiring within the warning period of `today`, already expired, or with an unknown
   * licence and no expiry that has passed or is near.
   */
  rights?: { filter: 'expiring' | 'expired' | 'unknown'; today: string; warnUntil: string };
  sort: AssetSort;
  limit: number;
  offset: number;
};

export type AssetsDatabase = {
  listAssets(filter: AssetFilter): Promise<{ items: AssetRowDb[]; total: number }>;
  getAsset(workspaceId: string, id: string): Promise<AssetRowDb | null>;
  createAsset(asset: AssetDb): Promise<void>;
  /** Assets whose last day of use is from `from` to `to`, both included, soonest first. */
  listAssetsExpiringBetween(
    workspaceId: string,
    from: string | null,
    to: string
  ): Promise<AssetRowDb[]>;
  /** Saves every field but the workspace and creation, and replaces the tags. */
  updateAsset(asset: AssetDb): Promise<boolean>;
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
  /** The tags in use in the workspace, with how many assets have each, by tag. */
  listTags(workspaceId: string): Promise<{ tag: string; count: number }[]>;
};
