import type {
  AiClassificationKind,
  AiModelProvider,
  AiProposalStatus
} from '@hyllahq/api-types/aiContract';

export type AiConfigDb = {
  workspace_id: string;
  enabled: boolean;
  provider: AiModelProvider;
  api_key_enc: string | null;
  base_url: string | null;
  model: string | null;
  temperature: number | null;
  system_prompt: string | null;
  /** Whether a scan for anomalies also asks the model */
  anomaly_check: boolean;
  /** The most records one scan gives the model */
  anomaly_check_max_records: number;
  updated_at: Date;
};

export type AiProposalDb = {
  id: string;
  workspace_id: string;
  entity_id: string;
  attribute_id: string;
  /** `''` when not localised or not channel specific, as in value candidates */
  locale: string;
  catalog: string;
  channel: string;
  /** The code of the provider, without the `ai:` of its value source */
  provider: string;
  model: string;
  value: unknown;
  /** What the model was given */
  input: unknown;
  /** What the record showed when the value was asked for; null for nothing */
  base_value: unknown;
  /** The file the value was read from, with its name then; null when it was not read from one */
  source_asset_id: string | null;
  source_name: string | null;
  source_evidence: string | null;
  status: AiProposalStatus;
  requested_by: string | null;
  created_at: Date;
  decided_by: string | null;
  decided_at: Date | null;
};

/** Where one provider proposes a value. */
export type AiProposalKey = Pick<
  AiProposalDb,
  'workspace_id' | 'entity_id' | 'attribute_id' | 'locale' | 'catalog' | 'channel' | 'provider'
>;

export type AiProposalQuery = {
  entity_id?: string;
  attribute_id?: string;
  status: AiProposalStatus;
  /** Only proposals older than this one */
  before?: { created_at: Date; id: string };
  limit: number;
};

/** A category or family a provider proposes for a record. */
export type AiClassificationDb = {
  id: string;
  workspace_id: string;
  entity_id: string;
  kind: AiClassificationKind;
  /** The tree of a proposed category; `''` for a family */
  tree_code: string;
  category_id: string | null;
  family_id: string | null;
  /** From 0 to 1, as the provider rates it */
  confidence: number;
  reason: string | null;
  provider: string;
  model: string;
  input: unknown;
  /** The family of the record when a family was asked for; null for a category */
  base_family: string | null;
  status: AiProposalStatus;
  requested_by: string | null;
  created_at: Date;
  decided_by: string | null;
  decided_at: Date | null;
};

export type AiClassificationQuery = {
  entity_id?: string;
  kind?: AiClassificationKind;
  status: AiProposalStatus;
  /** Only proposals at least this confident */
  min_confidence?: number;
  /** Only proposals older than this one */
  before?: { created_at: Date; id: string };
  limit: number;
};

/** A tag a provider proposes for an asset. */
export type AiTagProposalDb = {
  id: string;
  workspace_id: string;
  asset_id: string;
  tag: string;
  provider: string;
  model: string;
  input: unknown;
  status: AiProposalStatus;
  requested_by: string | null;
  created_at: Date;
  decided_by: string | null;
  decided_at: Date | null;
};

export type AiTagProposalQuery = {
  asset_id?: string;
  status: AiProposalStatus;
  /** Only proposals older than this one */
  before?: { created_at: Date; id: string };
  limit: number;
};

export type AiAltProposalDb = {
  id: string;
  workspace_id: string;
  link_id: string;
  locale: string;
  text: string;
  provider: string;
  model: string;
  input: unknown;
  status: AiProposalStatus;
  requested_by: string | null;
  created_at: Date;
  decided_by: string | null;
  decided_at: Date | null;
};

/** A proposal for the default alt text of an image, which belongs to the asset and to no link. */
export type AiDefaultAltProposalDb = Omit<AiAltProposalDb, 'link_id'> & { asset_id: string };

export type AiDatabase = {
  getConfig(workspaceId: string): Promise<AiConfigDb | null>;
  saveConfig(config: AiConfigDb): Promise<void>;
  /** Throws a `unique` DatabaseError when the provider already has an open proposal there. */
  insertProposal(proposal: AiProposalDb): Promise<void>;
  getProposal(workspaceId: string, id: string): Promise<AiProposalDb | null>;
  /** The open proposal of the provider for the value, otherwise the latest decided one. */
  latestProposal(key: AiProposalKey): Promise<AiProposalDb | null>;
  /** Newest first. */
  listProposals(workspaceId: string, query: AiProposalQuery): Promise<AiProposalDb[]>;
  /** Those of the entities with an open proposal for the value, from any provider. */
  listOpenProposalEntityIds(
    workspaceId: string,
    value: Omit<AiProposalKey, 'workspace_id' | 'entity_id' | 'provider'>,
    entityIds: readonly string[]
  ): Promise<string[]>;
  /** Decides an open proposal; false when it is no longer open. */
  closeProposal(
    workspaceId: string,
    id: string,
    status: Exclude<AiProposalStatus, 'proposed'>,
    decidedBy: string | null,
    at: Date
  ): Promise<boolean>;
  /**
   * Gives the proposals and classifications of an entity to another, as a merge does. An open
   * one is marked `replaced` where the target already has one for the same value, category or
   * family and provider.
   */
  moveProposals(workspaceId: string, fromEntity: string, toEntity: string, at: Date): Promise<void>;

  /** Makes the values read from one asset point at another, as a merge of assets does. */
  moveProposalSources(workspaceId: string, fromAsset: string, toAsset: string): Promise<void>;

  /** Throws a `unique` DatabaseError when the provider already proposes the tag there. */
  insertTagProposal(proposal: AiTagProposalDb): Promise<void>;
  getTagProposal(workspaceId: string, id: string): Promise<AiTagProposalDb | null>;
  /** Newest first. */
  listTagProposals(workspaceId: string, query: AiTagProposalQuery): Promise<AiTagProposalDb[]>;
  /** Decides an open proposal; false when it is no longer open. */
  closeTagProposal(
    workspaceId: string,
    id: string,
    status: Exclude<AiProposalStatus, 'proposed'>,
    decidedBy: string | null,
    at: Date
  ): Promise<boolean>;
  countOpenTagProposals(workspaceId: string): Promise<number>;

  /** Throws a `unique` DatabaseError when the provider already has an open proposal there. */
  insertAltProposal(proposal: AiAltProposalDb): Promise<void>;
  getAltProposal(workspaceId: string, id: string): Promise<AiAltProposalDb | null>;
  /** The open proposals for the links, newest first. */
  listOpenAltProposals(workspaceId: string, linkIds: readonly string[]): Promise<AiAltProposalDb[]>;
  /** Decides an open proposal; false when it is no longer open. */
  closeAltProposal(
    workspaceId: string,
    id: string,
    status: Exclude<AiProposalStatus, 'proposed'>,
    decidedBy: string | null,
    at: Date
  ): Promise<boolean>;

  /** Throws a `unique` DatabaseError when the provider has an open one for the asset and locale. */
  insertDefaultAltProposal(proposal: AiDefaultAltProposalDb): Promise<void>;
  getDefaultAltProposal(workspaceId: string, id: string): Promise<AiDefaultAltProposalDb | null>;
  /** The open proposals for the default alt text of the asset, newest first. */
  listOpenDefaultAltProposals(
    workspaceId: string,
    assetId: string
  ): Promise<AiDefaultAltProposalDb[]>;
  /** Decides an open proposal; false when it is no longer open. */
  closeDefaultAltProposal(
    workspaceId: string,
    id: string,
    status: Exclude<AiProposalStatus, 'proposed'>,
    decidedBy: string | null,
    at: Date
  ): Promise<boolean>;

  /** Throws a `unique` DatabaseError when the provider already proposes the same there. */
  insertClassification(classification: AiClassificationDb): Promise<void>;
  getClassification(workspaceId: string, id: string): Promise<AiClassificationDb | null>;
  /** The open proposals of a provider for a record, of a kind and, for categories, a tree. */
  openClassifications(
    workspaceId: string,
    entityId: string,
    kind: AiClassificationKind,
    treeCode: string,
    provider: string
  ): Promise<AiClassificationDb[]>;
  /** Newest first. */
  listClassifications(
    workspaceId: string,
    query: AiClassificationQuery
  ): Promise<AiClassificationDb[]>;
  /** Decides an open proposal; false when it is no longer open. */
  closeClassification(
    workspaceId: string,
    id: string,
    status: Exclude<AiProposalStatus, 'proposed'>,
    decidedBy: string | null,
    at: Date
  ): Promise<boolean>;
};
