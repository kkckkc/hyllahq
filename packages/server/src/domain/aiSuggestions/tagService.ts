import type { ExternalConnectorEnv } from '../externalConnectors/externalConnector';
import { randomUUID } from 'node:crypto';
import { ASSET_MAX_TAGS } from '@hyllahq/api-types/assetsContract';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { FileStorage } from '../../storage/fileStorage';
import type { AvailableProvider } from '../ai/aiProviders';
import type { AiTagProposalDb } from '../ai/db/aiDatabase';
import { readFileContent, UnreadableFileError } from '../ai/fileContent';
import type { Tagging } from '../ai/llmTagger';
import type { AssetRowDb } from '../assets/db/assetsDatabase';
import { openChangeSet } from '../history/historyService';
import type { WriteContext } from '../values/valueService';
import {
  SuggestionFailedError,
  SuggestionNotFoundError,
  SuggestionStateError
} from './suggestionService';

/** The most tags of the workspace a model is told of. */
const VOCABULARY = 200;

/** Asks a provider for the tags of an image and prepares proposals to store. */
export const askTags = async (
  db: DatabaseAdapter,
  context: WriteContext,
  provider: AvailableProvider,
  asset: AssetRowDb,
  {
    storage,
    timeoutMs,
    signal,
    external
  }: {
    storage: FileStorage;
    timeoutMs: number;
    signal?: AbortSignal;
    external?: ExternalConnectorEnv | undefined;
  }
): Promise<AiTagProposalDb[]> => {
  const { workspaceId } = context;
  if (!provider.tag) {
    throw new SuggestionStateError(`The provider '${provider.code}' cannot tag images`);
  }
  if (asset.kind !== 'image') {
    throw new UnreadableFileError('unsupported', 'Only images can be tagged');
  }
  const content = await readFileContent(storage, workspaceId, asset, undefined, { db, external });
  if (content.kind !== 'image') {
    throw new UnreadableFileError('unsupported', 'Only images can be tagged');
  }
  const vocabulary = (await db.assets.listTags(workspaceId))
    .toSorted((a, b) => b.count - a.count)
    .slice(0, VOCABULARY)
    .map(({ tag }) => tag);

  let tagging: Tagging;
  try {
    const timeout = AbortSignal.timeout(timeoutMs);
    tagging = await provider.tag(
      { name: asset.name, image: content.image, tags: asset.tags, vocabulary },
      signal ? AbortSignal.any([signal, timeout]) : timeout
    );
  } catch (error) {
    throw new SuggestionFailedError(`The provider '${provider.code}' could not suggest tags`, {
      cause: error
    });
  }

  const now = new Date();
  return tagging.tags.map(tag => ({
    id: randomUUID(),
    workspace_id: workspaceId,
    asset_id: asset.id,
    tag,
    provider: provider.code,
    model: tagging.model,
    input: { sent: tagging.input },
    status: 'proposed',
    requested_by: context.actor ?? null,
    created_at: now,
    decided_by: null,
    decided_at: null
  }));
};

/** Replaces the open proposals of the provider for the asset. Run inside a transaction. */
export const storeTags = async (
  tx: DatabaseAdapter,
  context: WriteContext,
  assetId: string,
  provider: string,
  proposals: readonly AiTagProposalDb[]
) => {
  const { workspaceId } = context;
  const open = await tx.ai.listTagProposals(workspaceId, {
    asset_id: assetId,
    status: 'proposed',
    limit: 100
  });
  for (const earlier of open.filter(proposal => proposal.provider === provider)) {
    await tx.ai.closeTagProposal(
      workspaceId,
      earlier.id,
      'replaced',
      context.actor ?? null,
      new Date()
    );
  }
  try {
    for (const proposal of proposals) await tx.ai.insertTagProposal(proposal);
  } catch (error) {
    if (!(error instanceof DatabaseError) || error.code !== 'unique') throw error;
    throw new SuggestionStateError('Tags for the asset were suggested at the same time');
  }
};

/** Accepts or rejects an open tag proposal; accepting adds the tag to the asset. */
export const reviewTag = async (
  db: DatabaseAdapter,
  context: WriteContext,
  id: string,
  decision: 'accept' | 'reject'
) =>
  db.core.transaction(async tx => {
    const { workspaceId } = context;
    // Under the workspace write lock, so that no other change of the tags is lost
    await openChangeSet(tx, { workspaceId, actor: context.actor ?? null });
    const proposal = await tx.ai.getTagProposal(workspaceId, id);
    if (!proposal) throw new SuggestionNotFoundError('Suggestion not found');
    const claimed = await tx.ai.closeTagProposal(
      workspaceId,
      id,
      decision === 'accept' ? 'accepted' : 'rejected',
      context.actor ?? null,
      new Date()
    );
    if (!claimed) throw new SuggestionStateError('The suggestion has already been decided');
    if (decision === 'reject') return;
    const current = await tx.assets.getAsset(workspaceId, proposal.asset_id);
    if (!current) throw new SuggestionNotFoundError('Asset not found');
    const { created_by_name: _, usage_count: __, duplicate_of_name: ___, ...asset } = current;
    const tags = [...new Set([...asset.tags, proposal.tag])].sort();
    if (tags.length > ASSET_MAX_TAGS) {
      throw new SuggestionStateError(`An asset has at most ${ASSET_MAX_TAGS} tags`);
    }
    await tx.assets.updateAsset({
      ...asset,
      tags,
      updated_by: context.actor ?? null,
      updated_at: new Date()
    });
  });
