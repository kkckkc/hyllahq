import { scopeOfAddress } from '../values/valueScope';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import { aiSource } from '@hyllahq/api-types/attributeOwnership';
import type { Access } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import type { Suggestion } from '../../plugins/aiProviders';
import type { AvailableProvider } from '../ai/aiProviders';
import type { AiProposalDb } from '../ai/db/aiDatabase';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import { mustPropose } from '../changePolicy/changePolicyService';
import { createRequest } from '../changeRequests/changeRequestService';
import {
  parseForAttribute,
  readValues,
  requireWritable,
  type ValueAddress,
  ValueError,
  type WriteContext
} from '../values/valueService';
import { toApi } from '../values/valuesOrpc';
import { groupsByAttribute } from '../workspace/recordAccess';
import { shownValue, writeSuggestedValue } from './suggestedValue';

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

const addressOf = (proposal: AiProposalDb) => ({
  entityId: proposal.entity_id,
  attributeId: proposal.attribute_id,
  locale: proposal.locale,
  catalog: proposal.catalog,
  channel: proposal.channel,
  source: aiSource(proposal.provider)
});

const applyProposal = (tx: DatabaseAdapter, context: WriteContext, proposal: AiProposalDb) => {
  const address = addressOf(proposal);
  const writer = {
    ...context,
    changeSource: address.source,
    rawRef: proposal.model,
    message: context.message ?? 'Accepted an AI suggestion'
  };
  return writeSuggestedValue(
    tx,
    writer,
    address,
    proposal.value,
    message => new SuggestionStateError(message)
  );
};

/** Submits the accepted value for approval, where the change policy has the user propose it. */
const submitProposal = async (
  tx: DatabaseAdapter,
  context: WriteContext,
  access: Access,
  userId: string,
  proposal: AiProposalDb
) => {
  const attribute = await tx.attributes.getAttribute(context.workspaceId, proposal.attribute_id);
  const { request } = await createRequest(
    tx,
    { workspaceId: context.workspaceId, userId, token: context.token ?? null, access },
    {
      entity_id: proposal.entity_id,
      title: `AI suggestion: ${attribute?.label ?? proposal.attribute_id}`.slice(0, 200),
      items: [
        {
          attribute_id: proposal.attribute_id,
          locale: toApi(proposal.locale),
          catalog: toApi(proposal.catalog),
          channel: toApi(proposal.channel),
          value: proposal.value,
          source: aiSource(proposal.provider),
          raw_ref: proposal.model
        }
      ],
      submit: true
    }
  );
  return request.id;
};

/**
 * Accepts or rejects an open proposal. Returns it as decided, with the change request an accepted
 * value was submitted in when the change policy covers it; the record then stays as it is.
 */
export const reviewProposal = async (
  db: DatabaseAdapter,
  context: WriteContext & { actor: string },
  access: Access,
  id: string,
  decision: 'accept' | 'reject',
  { overwriteStale = false }: { overwriteStale?: boolean | undefined } = {}
): Promise<{ proposal: AiProposalDb; changeRequestId: string | null }> =>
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
    let changeRequestId: string | null = null;
    if (decision === 'accept') {
      const groups = (await groupsByAttribute(tx, workspaceId)).get(proposal.attribute_id);
      if (mustPropose(access, groups)) {
        changeRequestId = await submitProposal(tx, context, access, context.actor, proposal);
      } else await applyProposal(tx, context, proposal);
    }
    return { proposal: (await tx.ai.getProposal(workspaceId, id))!, changeRequestId };
  });
