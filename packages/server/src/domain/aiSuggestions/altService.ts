import type { ExternalConnectorEnv } from '../externalConnectors/externalConnector';
import { randomUUID } from 'node:crypto';
import { aiSource } from '@hyllahq/api-types/attributeOwnership';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { FileStorage } from '../../storage/fileStorage';
import type { AvailableProvider } from '../ai/aiProviders';
import type { AiAltProposalDb, AiDefaultAltProposalDb } from '../ai/db/aiDatabase';
import { readFileContent, UnreadableFileError } from '../ai/fileContent';
import type { AltText } from '../ai/llmAltWriter';
import { setAlt } from '../assets/assetLinkService';
import { setDefaultAlt } from '../assets/assetService';
import type { AssetRowDb } from '../assets/db/assetsDatabase';
import { refreshCompletenessBelow } from '../completeness/completenessService';
import { openChangeSet } from '../history/historyService';
import type { WriteContext } from '../values/valueService';
import {
  SuggestionFailedError,
  SuggestionNotFoundError,
  SuggestionStateError
} from './suggestionService';

/**
 * Asks a provider for the alt text of an image in a locale and prepares a proposal to store, to
 * which the caller adds what it is for: a link of the image, or the image itself.
 */
export const askAlt = async (
  context: WriteContext,
  provider: AvailableProvider,
  request: {
    asset: AssetRowDb;
    /** The title of the record, when the caller may read it; left out when it is for no record */
    record?: string;
    locale: { code: string; name: string | null };
    /** The alt text of the link or image in other locales that the caller may read */
    existing: Record<string, string>;
  },
  {
    storage,
    timeoutMs,
    signal,
    dam
  }: {
    storage: FileStorage;
    timeoutMs: number;
    signal?: AbortSignal;
    dam?: { db: DatabaseAdapter; external?: ExternalConnectorEnv | undefined };
  }
): Promise<Omit<AiAltProposalDb, 'link_id'>> => {
  const { workspaceId } = context;
  const { asset, record, locale, existing } = request;
  if (!provider.describe) {
    throw new SuggestionStateError(`The provider '${provider.code}' cannot write alt text`);
  }
  if (asset.kind !== 'image') {
    throw new UnreadableFileError('unsupported', 'Only images have alt text');
  }
  const content = await readFileContent(storage, workspaceId, asset, undefined, dam);
  if (content.kind !== 'image') {
    throw new UnreadableFileError('unsupported', 'Only images have alt text');
  }

  let alt: AltText;
  try {
    const timeout = AbortSignal.timeout(timeoutMs);
    alt = await provider.describe(
      {
        name: asset.name,
        ...(record === undefined ? {} : { record }),
        image: content.image,
        locale,
        existing
      },
      signal ? AbortSignal.any([signal, timeout]) : timeout
    );
  } catch (error) {
    throw new SuggestionFailedError(`The provider '${provider.code}' could not suggest alt text`, {
      cause: error
    });
  }

  return {
    id: randomUUID(),
    workspace_id: workspaceId,
    locale: locale.code,
    text: alt.text,
    provider: provider.code,
    model: alt.model,
    input: { sent: alt.input },
    status: 'proposed',
    requested_by: context.actor ?? null,
    created_at: new Date(),
    decided_by: null,
    decided_at: null
  };
};

/** Replaces the open proposal of the provider for the link and locale. Run inside a transaction. */
export const storeAlt = async (
  tx: DatabaseAdapter,
  context: WriteContext,
  proposal: AiAltProposalDb
) => {
  const { workspaceId } = context;
  const open = await tx.ai.listOpenAltProposals(workspaceId, [proposal.link_id]);
  for (const earlier of open.filter(
    candidate => candidate.locale === proposal.locale && candidate.provider === proposal.provider
  )) {
    await tx.ai.closeAltProposal(
      workspaceId,
      earlier.id,
      'replaced',
      context.actor ?? null,
      new Date()
    );
  }
  try {
    await tx.ai.insertAltProposal(proposal);
  } catch (error) {
    if (!(error instanceof DatabaseError) || error.code !== 'unique') throw error;
    throw new SuggestionStateError('Alt text for the link was suggested at the same time');
  }
};

/**
 * Accepts or rejects an open alt text proposal. Accepting sets the alt text of the link, or the
 * default of the image it links, which leaves the text of the link as it is.
 */
export const reviewAlt = async (
  db: DatabaseAdapter,
  context: WriteContext & { actor: string },
  target: { link: string; locale: string; proposal: string },
  decision: 'accept' | 'reject',
  on: 'link' | 'asset' = 'link'
) =>
  db.core.transaction(async tx => {
    const { workspaceId, actor } = context;
    // Who proposed it never changes, so that can be read before the lock
    const provider = (await tx.ai.getAltProposal(workspaceId, target.proposal))?.provider;
    if (provider === undefined) throw new SuggestionNotFoundError('Suggestion not found');
    // Under the workspace write lock, so that no other change of the alt text is lost
    const changeSet = await openChangeSet(tx, {
      workspaceId,
      actor,
      token: context.token ?? null,
      source: aiSource(provider),
      message: decision === 'accept' ? 'Accepted an AI suggestion' : null
    });
    const proposal = await tx.ai.getAltProposal(workspaceId, target.proposal);
    if (!proposal || proposal.link_id !== target.link || proposal.locale !== target.locale) {
      throw new SuggestionNotFoundError('Suggestion not found');
    }
    const claimed = await tx.ai.closeAltProposal(
      workspaceId,
      proposal.id,
      decision === 'accept' ? 'accepted' : 'rejected',
      actor,
      new Date()
    );
    if (!claimed) throw new SuggestionStateError('The suggestion has already been decided');
    if (decision === 'reject') return;
    const link = await tx.assetLinks.getLink(workspaceId, proposal.link_id);
    if (!link) throw new SuggestionNotFoundError('Asset link not found');
    if (!(await tx.locales.getLocale(workspaceId, proposal.locale))) {
      throw new SuggestionNotFoundError('Locale not found');
    }
    if (on === 'asset') {
      await setDefaultAlt(tx, context, link.asset_id, proposal.locale, proposal.text);
      return;
    }
    await setAlt(tx, { workspaceId, actor, changeSet }, link, proposal.locale, proposal.text);
    // Alt text can be required by a role, which completeness depends on
    await refreshCompletenessBelow(tx, workspaceId, [link.entity_id]);
  });

/**
 * Replaces the open proposal of the provider for the default alt text of the image in the locale.
 * Refused when the file, given by its key, was replaced since the model saw it. Run inside a
 * transaction.
 */
export const storeDefaultAlt = async (
  tx: DatabaseAdapter,
  context: WriteContext & { actor: string },
  proposal: AiDefaultAltProposalDb,
  fileKey: string
) => {
  const { workspaceId, actor } = context;
  // Under the workspace write lock, so that the file is not replaced meanwhile
  await openChangeSet(tx, { workspaceId, actor });
  const asset = await tx.assets.getAsset(workspaceId, proposal.asset_id);
  if (!asset) throw new SuggestionNotFoundError('Asset not found');
  if (asset.file_key !== fileKey) {
    throw new SuggestionStateError('The file was replaced while alt text was suggested');
  }
  const open = await tx.ai.listOpenDefaultAltProposals(workspaceId, proposal.asset_id);
  for (const earlier of open) {
    if (earlier.locale !== proposal.locale || earlier.provider !== proposal.provider) continue;
    await tx.ai.closeDefaultAltProposal(workspaceId, earlier.id, 'replaced', actor, new Date());
  }
  await tx.ai.insertDefaultAltProposal(proposal);
};

/** Accepts or rejects an open proposal for the default alt text of an image; accepting sets it. */
export const reviewDefaultAlt = async (
  db: DatabaseAdapter,
  context: WriteContext & { actor: string },
  target: { asset: string; locale: string; proposal: string },
  decision: 'accept' | 'reject'
) =>
  db.core.transaction(async tx => {
    const { workspaceId, actor } = context;
    // Under the workspace write lock, so that no other change of the alt text is lost
    await openChangeSet(tx, { workspaceId, actor });
    const proposal = await tx.ai.getDefaultAltProposal(workspaceId, target.proposal);
    if (!proposal || proposal.asset_id !== target.asset || proposal.locale !== target.locale) {
      throw new SuggestionNotFoundError('Suggestion not found');
    }
    const claimed = await tx.ai.closeDefaultAltProposal(
      workspaceId,
      proposal.id,
      decision === 'accept' ? 'accepted' : 'rejected',
      actor,
      new Date()
    );
    if (!claimed) throw new SuggestionStateError('The suggestion has already been decided');
    if (decision === 'reject') return;
    if (!(await tx.locales.getLocale(workspaceId, proposal.locale))) {
      throw new SuggestionNotFoundError('Locale not found');
    }
    await setDefaultAlt(tx, context, proposal.asset_id, proposal.locale, proposal.text);
  });
