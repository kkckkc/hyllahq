/** An asset as a DAM describes it. The server validates it before using it. */
export type DamAsset = {
  /** Identifies the asset in the DAM for as long as it exists */
  id: string;
  /** The file name */
  name: string;
  content_type: string;
  /** In bytes */
  size: number;
  /** Changes whenever the file does, such as a version number or a hash */
  revision: string;
  tags?: string[];
  licence?: 'owned' | 'licensed' | 'unknown';
  licence_holder?: string | null;
  licence_note?: string | null;
  /** The last day of use, as YYYY-MM-DD */
  expires_at?: string | null;
};

export type DamSearch = { text?: string; cursor?: string };

export type DamSearchPage = {
  assets: DamAsset[];
  /** Given back to get the next page; absent on the last one */
  next_cursor?: string;
};

export type DamPreview = { content_type: string; body: ReadableStream<Uint8Array> };

export type DamContext<Config = unknown> = {
  config: Config;
  workspaceId: string;
  /** Aborted when the call must stop; pass it to requests */
  signal: AbortSignal;
};

/**
 * A digital asset management system whose assets are linked rather than copied: HyllaHQ keeps
 * what it derives from a file (thumbnail and renditions), and reads the original from the DAM
 * when it is needed. The members are methods so that DAMs of different configs fit in one list.
 */
export type PluginDam<Config = unknown> = {
  /** The code without the plugin prefix */
  code: string;
  label: string;
  search(query: DamSearch, context: DamContext<Config>): Promise<DamSearchPage>;
  /** Null when the asset is no longer in the DAM */
  get(id: string, context: DamContext<Config>): Promise<DamAsset | null>;
  /** The original file */
  read(id: string, context: DamContext<Config>): Promise<ReadableStream<Uint8Array>>;
  /** A small image to choose by; null when the asset has none */
  preview?(id: string, context: DamContext<Config>): Promise<DamPreview | null>;
};
