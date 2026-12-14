import type { AiModelProvider, AiProposalStatus } from '@hyllahq/api-types/aiContract';

export type AiConfigDb = {
  workspace_id: string;
  enabled: boolean;
  provider: AiModelProvider;
  api_key_enc: string | null;
  base_url: string | null;
  model: string | null;
  temperature: number | null;
  system_prompt: string | null;
  updated_at: Date;
};

export type AiProposalDb = {
  id: string;
  workspace_id: string;
  entity_id: string;
  attribute_id: string;
  /** `''` when not localised or not channel specific, as in value candidates */
  locale: string;
  channel: string;
  /** The code of the provider, without the `ai:` of its value source */
  provider: string;
  model: string;
  value: unknown;
  /** What the model was given */
  input: unknown;
  /** What the record showed when the value was asked for; null for nothing */
  base_value: unknown;
  status: AiProposalStatus;
  requested_by: string | null;
  created_at: Date;
  decided_by: string | null;
  decided_at: Date | null;
};

/** Where one provider proposes a value. */
export type AiProposalKey = Pick<
  AiProposalDb,
  'workspace_id' | 'entity_id' | 'attribute_id' | 'locale' | 'channel' | 'provider'
>;

export type AiProposalQuery = {
  entity_id?: string;
  attribute_id?: string;
  status: AiProposalStatus;
  /** Only proposals older than this one */
  before?: { created_at: Date; id: string };
  limit: number;
};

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
  /** Decides an open proposal; false when it is no longer open. */
  closeProposal(
    workspaceId: string,
    id: string,
    status: Exclude<AiProposalStatus, 'proposed'>,
    decidedBy: string | null,
    at: Date
  ): Promise<boolean>;
  /**
   * Gives the proposals of an entity to another, as a merge does. An open one is marked
   * `replaced` where the target already has one for the same value and provider.
   */
  moveProposals(workspaceId: string, fromEntity: string, toEntity: string, at: Date): Promise<void>;
};
