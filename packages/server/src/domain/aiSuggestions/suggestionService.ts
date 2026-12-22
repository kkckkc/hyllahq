import { scopeOfAddress } from '../values/valueScope';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import { aiSource } from '@hyllahq/api-types/attributeOwnership';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { Suggestion } from '../../plugins/aiProviders';
import type { AvailableProvider } from '../ai/aiProviders';
import type { AiProposalDb } from '../ai/db/aiDatabase';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import {
  parseForAttribute,
  readValues,
  requireWritable,
  setValue,
  type ValueAddress,
  ValueError,
  type WriteContext
} from '../values/valueService';
import { setAsideOutranking } from '../values/setAside';
import { toApi } from '../values/valuesOrpc';

/** The provider did not give a value that can be proposed. */
export class SuggestionFailedError extends Error {}

/** The state of the proposal, or of the value, does not allow the operation. */
export class SuggestionStateError extends Error {}

/** The record shows something else than when the value was proposed. */
export class SuggestionStaleError extends SuggestionStateError {
  constructor() {
    super('The value has changed since it was proposed');
  }
}

export class SuggestionNotFoundError extends Error {}

/** What the record shows at the address; null for nothing. */
export const shownValue = async (
  db: DatabaseAdapter,
  workspaceId: string,
  address: Omit<ValueAddress, 'source'>,
  readable?: (attributeId: string, locale: string) => boolean
): Promise<unknown> => {
  const values = await readValues(db, workspaceId, address.entityId, scopeOfAddress(address), {
    readable
  });
  return values.find(value => value.attribute_id === address.attributeId)?.value ?? null;
};

/**
 * The locale the record is described in when the value asked for has none, so that its names and
 * texts are still told: the first that does not fall back to another.
 */
export const mainLocale = async (db: DatabaseAdapter, workspaceId: string) => {
  const locales = (await db.locales.listLocales(workspaceId)).filter(locale => locale.enabled);
  return (locales.find(locale => locale.fallback_code === null) ?? locales[0])?.code ?? '';
};

/**
 * Asks a provider for a value and prepares a proposal to store. The provider is given only
 * the values `readable` lets the user see, and is called outside any transaction.
 */
export const askValue = async (
  db: DatabaseAdapter,
  context: WriteContext,
  provider: AvailableProvider,
  attribute: AttributeDb,
  target: Omit<ValueAddress, 'source'>,
  {
    instructions,
    readable,
    timeoutMs,
    signal,
    transform,
    onDelta
  }: {
    instructions: string | null;
    readable: (attributeId: string, locale: string) => boolean;
    timeoutMs: number;
    signal?: AbortSignal;
    transform?: (value: unknown) => unknown;
    /** Receives partial text while the provider writes */
    onDelta?: (text: string) => void;
  }
): Promise<AiProposalDb> => {
  const { workspaceId } = context;
  // Refused before the model is asked, when accepting could never succeed
  await requireWritable(db, workspaceId, { ...target, source: aiSource(provider.code) });
  if (provider.types && !provider.types.includes(attribute.type)) {
    throw new ValueError(`Values of the type '${attribute.type}' cannot be suggested`);
  }

  const codes = new Map(
    (await db.attributes.listAttributes(workspaceId, false)).map(a => [a.id, a.code])
  );
  const shown = await readValues(
    db,
    workspaceId,
    target.entityId,
    { ...scopeOfAddress(target), locale: target.locale || (await mainLocale(db, workspaceId)) },
    { readable }
  );
  const request = {
    attribute: {
      code: attribute.code,
      label: attribute.label,
      description: attribute.description,
      type: attribute.type,
      config: attribute.config
    },
    locale: toApi(target.locale ?? ''),
    catalog: toApi(target.catalog ?? ''),
    channel: toApi(target.channel ?? ''),
    values: Object.fromEntries(
      shown.flatMap(value => {
        const code = codes.get(value.attribute_id);
        return code === undefined ? [] : [[code, value.value]];
      })
    ),
    instructions
  };
  const base = await shownValue(db, workspaceId, target);

  let suggestion: Suggestion;
  try {
    const timeout = AbortSignal.timeout(timeoutMs);
    suggestion = await provider.suggest(
      request,
      signal ? AbortSignal.any([signal, timeout]) : timeout,
      onDelta
    );
  } catch (error) {
    throw new SuggestionFailedError(`The provider '${provider.code}' could not suggest a value`, {
      cause: error
    });
  }

  let value: unknown;
  try {
    value = await parseForAttribute(
      db,
      workspaceId,
      attribute,
      transform ? transform(suggestion.value) : suggestion.value
    );
  } catch (error) {
    if (!(error instanceof AttributeValueError) && !(error instanceof ValueError)) throw error;
    throw new SuggestionFailedError(`The suggested value was refused: ${error.message}`);
  }

  const proposal: AiProposalDb = {
    id: randomUUID(),
    workspace_id: workspaceId,
    entity_id: target.entityId,
    attribute_id: target.attributeId,
    ...scopeOfAddress(target),
    provider: provider.code,
    model: suggestion.model,
    value,
    input: {
      request,
      ...(suggestion.input === undefined ? {} : { sent: suggestion.input })
    },
    base_value: base,
    source_asset_id: null,
    source_name: null,
    source_evidence: null,
    status: 'proposed',
    requested_by: context.actor ?? null,
    created_at: new Date(),
    decided_by: null,
    decided_at: null
  };
  return proposal;
};

/** Replaces an earlier open proposal from this provider. Run inside a transaction. */
export const storeProposal = async (tx: DatabaseAdapter, proposal: AiProposalDb) => {
  const workspaceId = proposal.workspace_id;
  try {
    const earlier = await tx.ai.latestProposal(proposal);
    if (earlier?.status === 'proposed') {
      await tx.ai.closeProposal(
        workspaceId,
        earlier.id,
        'replaced',
        proposal.requested_by,
        proposal.created_at
      );
    }
    await tx.ai.insertProposal(proposal);
  } catch (error) {
    if (!(error instanceof DatabaseError) || error.code !== 'unique') throw error;
    throw new SuggestionStateError('Another suggestion for the value was made at the same time');
  }
  return proposal;
};

export const suggestValue = async (...args: Parameters<typeof askValue>) => {
  const proposal = await askValue(...args);
  return args[0].core.transaction(tx => storeProposal(tx, proposal));
};

/**
 * Writes an accepted value as that of `ai:<provider>`. A value set by hand or accepted from
 * another provider that would still be shown is set aside, as accepting an upstream value does;
 * a value of a rule or an import with precedence stands, and the proposal is refused.
 */
const applyProposal = async (
  tx: DatabaseAdapter,
  context: WriteContext,
  proposal: AiProposalDb
) => {
  const address = {
    entityId: proposal.entity_id,
    attributeId: proposal.attribute_id,
    locale: proposal.locale,
    catalog: proposal.catalog,
    channel: proposal.channel,
    source: aiSource(proposal.provider)
  };
  const writer = {
    ...context,
    changeSource: address.source,
    rawRef: proposal.model,
    message: context.message ?? 'Accepted an AI suggestion'
  };
  await setAsideOutranking(
    tx,
    writer,
    address,
    proposal.value,
    source =>
      new SuggestionStateError(`The value of '${source}' has precedence and would still be shown`)
  );
  await setValue(tx, writer, address, proposal.value);
};

/** Accepts or rejects an open proposal. Returns it as decided. */
export const reviewProposal = async (
  db: DatabaseAdapter,
  context: WriteContext,
  id: string,
  decision: 'accept' | 'reject',
  { overwriteStale = false }: { overwriteStale?: boolean } = {}
): Promise<AiProposalDb> =>
  db.core.transaction(async tx => {
    const { workspaceId } = context;
    const proposal = await tx.ai.getProposal(workspaceId, id);
    if (!proposal) throw new SuggestionNotFoundError('Suggestion not found');
    const decided = () => new SuggestionStateError('The suggestion has already been decided');
    if (proposal.status !== 'proposed') throw decided();
    if (decision === 'accept' && !overwriteStale) {
      const now = await shownValue(tx, workspaceId, {
        entityId: proposal.entity_id,
        attributeId: proposal.attribute_id,
        locale: proposal.locale,
        catalog: proposal.catalog,
        channel: proposal.channel
      });
      if (!isDeepStrictEqual(now, proposal.base_value)) throw new SuggestionStaleError();
    }
    const claimed = await tx.ai.closeProposal(
      workspaceId,
      id,
      decision === 'accept' ? 'accepted' : 'rejected',
      context.actor ?? null,
      new Date()
    );
    if (!claimed) throw decided();
    if (decision === 'accept') await applyProposal(tx, context, proposal);
    return (await tx.ai.getProposal(workspaceId, id))!;
  });
