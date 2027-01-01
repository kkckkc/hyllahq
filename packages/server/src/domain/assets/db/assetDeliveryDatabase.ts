import type {
  AssetRuleType,
  DeliveryMode,
  RenditionFormat
} from '@hyllahq/api-types/assetDeliveryContract';

export type ChannelRenditionDb = {
  code: string;
  format: RenditionFormat;
  max_width: number;
  max_height: number;
  fit: 'inside' | 'cover';
  quality: number;
};

export type ChannelAssetRuleDb = {
  id: string;
  type: AssetRuleType;
  role_code: string | null;
  count: number | null;
};

/** What a channel takes of assets. Renditions and rules are in the order they are shown. */
export type ChannelAssetConfigDb = {
  channel_code: string;
  video: DeliveryMode;
  document: DeliveryMode;
  renditions: ChannelRenditionDb[];
  rules: ChannelAssetRuleDb[];
  /** Whether renditions of images can be fetched without signing in. */
  public_images: boolean;
};

export type AssetRenditionDb = {
  workspace_id: string;
  asset_id: string;
  channel_code: string;
  rendition_code: string;
  file_key: string;
  content_type: string;
  width: number;
  height: number;
  size: number;
  /** The hash of the file it was made from. */
  source_sha256: string;
  /** The rendition settings it was made with, as JSON, to tell when they changed. */
  spec: string;
  created_at: Date;
};

/** A rendition that is no longer the one delivered, whose file is kept for links to it. */
export type RetiredRenditionDb = AssetRenditionDb & { retired_at: Date };

/** The file of an asset, or of a language version of it, that was replaced. */
export type RetiredFileDb = {
  workspace_id: string;
  asset_id: string;
  /** The scope of the storage it is in. */
  scope: string;
  file_key: string;
  retired_at: Date;
};

/**
 * Delivery of assets to channels: which channels a link is limited to, what each channel takes, and
 * the renditions made for it. Errors are DatabaseErrors: `foreign` for an unknown link, channel or
 * asset.
 */
export type AssetDeliveryDatabase = {
  /** The channels links are limited to; a link without any goes to every channel. */
  listLinkChannels(
    workspaceId: string,
    linkIds: readonly string[]
  ): Promise<{ link_id: string; channel_code: string }[]>;
  /** The links limited to a channel, each with all the channels it is limited to. */
  listLinksOfChannel(
    workspaceId: string,
    channel: string
  ): Promise<{ link_id: string; channels: string[] }[]>;
  /** Replaces the channels of a link; none means every channel. */
  setLinkChannels(workspaceId: string, linkId: string, channels: readonly string[]): Promise<void>;

  /** A channel without a configuration takes files and has no renditions or rules. */
  getChannelConfig(workspaceId: string, channel: string): Promise<ChannelAssetConfigDb>;
  /** The configurations of the channels that have one. */
  listChannelConfigs(workspaceId: string): Promise<ChannelAssetConfigDb[]>;
  replaceChannelConfig(workspaceId: string, config: ChannelAssetConfigDb): Promise<void>;

  /** The renditions of any of the assets, by asset, channel and rendition. */
  listRenditions(
    workspaceId: string,
    filter: { assetIds?: readonly string[]; channel?: string }
  ): Promise<AssetRenditionDb[]>;
  /** The rendition whose file has the key, also a retired one, or null. */
  getRenditionByFile(workspaceId: string, fileKey: string): Promise<AssetRenditionDb | null>;
  /** Adds the rendition, or replaces what the channel has under its code. */
  upsertRendition(rendition: AssetRenditionDb): Promise<void>;
  /** Whether it existed. */
  deleteRendition(
    workspaceId: string,
    assetId: string,
    channel: string,
    renditionCode: string
  ): Promise<boolean>;

  /** Keeps the rendition for links to its file; `upsertRendition` or `deleteRendition` replaces it. */
  retireRendition(rendition: AssetRenditionDb, at: Date): Promise<void>;
  /** Those of any of the assets, or of the channel. */
  listRetiredRenditions(
    workspaceId: string,
    filter: { assetIds?: readonly string[]; channel?: string }
  ): Promise<RetiredRenditionDb[]>;
  /** Of every workspace. */
  listRetiredBefore(before: Date): Promise<RetiredRenditionDb[]>;
  deleteRetiredRendition(workspaceId: string, fileKey: string): Promise<void>;

  /** Keeps a replaced file for releases that may send it; gives it to the asset when known already. */
  retireFile(file: RetiredFileDb): Promise<void>;
  listRetiredFiles(workspaceId: string, assetIds: readonly string[]): Promise<RetiredFileDb[]>;
  /** Of every workspace, by workspace. */
  listRetiredFilesBefore(before: Date): Promise<RetiredFileDb[]>;
  deleteRetiredFile(workspaceId: string, fileKey: string): Promise<void>;

  /** The images of the workspace. */
  listImageAssetIds(workspaceId: string): Promise<string[]>;
  /** The result of the white background check by asset; assets not checked are left out. */
  listWhiteBackground(
    workspaceId: string,
    assetIds: readonly string[]
  ): Promise<Map<string, boolean>>;
  setWhiteBackground(workspaceId: string, assetId: string, white: boolean | null): Promise<void>;
};
