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

export type AssetFilter = {
  workspaceId: string;
  kind?: AssetKind;
  /** Assets with every one of these tags. */
  tags?: string[];
  /** Part of the name, matched without regard to case. */
  search?: string;
  sort: AssetSort;
  limit: number;
  offset: number;
};

export type AssetsDatabase = {
  listAssets(filter: AssetFilter): Promise<{ items: AssetRowDb[]; total: number }>;
  getAsset(workspaceId: string, id: string): Promise<AssetRowDb | null>;
  createAsset(asset: AssetDb): Promise<void>;
  /** Saves every field but the workspace and creation, and replaces the tags. */
  updateAsset(asset: AssetDb): Promise<boolean>;
  /** Returns what was deleted, so that its files can be removed too. */
  deleteAsset(workspaceId: string, id: string): Promise<AssetDb | null>;
  /** The tags in use in the workspace, with how many assets have each, by tag. */
  listTags(workspaceId: string): Promise<{ tag: string; count: number }[]>;
};
