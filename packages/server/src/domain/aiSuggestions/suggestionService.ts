import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import type { DatabaseAdapter } from '../../db/database';
import type { PluginAiProvider, Suggestion } from '../../plugins/aiProviders';
import type { Installed } from '../../plugins/extensions';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import {
  keyOf,
  readValues,
  setValue,
  setValueState,
  type ValueAddress,
  type WriteContext
} from '../values/valueService';
import { toApi } from '../values/valuesOrpc';

const TIMEOUT_MS = 60_000;

/** The provider did not give a value that can be proposed. */
export class SuggestionFailedError extends Error {}

/** The state of the suggestion at the address does not allow the operation. */
export class SuggestionStateError extends Error {}

export class SuggestionNotFoundError extends Error {}

export const aiSource = (provider: string) => `ai:${provider}`;

const candidateAt = (db: DatabaseAdapter, context: WriteContext, address: ValueAddress) =>
  db.values.getCandidate(keyOf(context.workspaceId, address));

/** A suggestion replaces what the provider proposed before, but never an accepted value. */
const requireNotAccepted = async (
  db: DatabaseAdapter,
  context: WriteContext,
  address: ValueAddress
) => {
  if ((await candidateAt(db, context, address))?.state === 'active') {
    throw new SuggestionStateError(
      'A value of this provider is already accepted here, and a new suggestion would replace it'
    );
  }
};

/**
 * Asks a provider for a value and stores it as a proposal. The provider is given only the values
 * `readable` lets the user see, and is called outside any transaction.
 */
export const suggestValue = async (
  db: DatabaseAdapter,
  context: WriteContext,
  { code, item: provider, config }: Installed<PluginAiProvider>,
  attribute: AttributeDb,
  target: Omit<ValueAddress, 'source'>,
  {
    instructions,
    readable
  }: {
    instructions: string | null;
    readable: (attributeId: string, locale: string) => boolean;
  }
) => {
  const address = { ...target, source: aiSource(code) };
  await requireNotAccepted(db, context, address);

  const codes = new Map(
    (await db.attributes.listAttributes(context.workspaceId, false)).map(a => [a.id, a.code])
  );
  const shown = await readValues(
    db,
    context.workspaceId,
    address.entityId,
    { locale: address.locale ?? '', channel: address.channel ?? '' },
    { readable }
  );

  let suggestion: Suggestion;
  try {
    suggestion = await provider.suggest(
      {
        attribute: {
          code: attribute.code,
          label: attribute.label,
          description: attribute.description,
          type: attribute.type,
          config: attribute.config
        },
        locale: toApi(address.locale ?? ''),
        channel: toApi(address.channel ?? ''),
        values: Object.fromEntries(
          shown.flatMap(value => {
            const code = codes.get(value.attribute_id);
            return code === undefined ? [] : [[code, value.value]];
          })
        ),
        instructions
      },
      { config, signal: AbortSignal.timeout(TIMEOUT_MS) }
    );
  } catch (error) {
    throw new SuggestionFailedError(`The provider '${code}' could not suggest a value`, {
      cause: error
    });
  }

  try {
    await db.core.transaction(async tx => {
      // Accepted while the provider was working
      await requireNotAccepted(tx, context, address);
      await setValue(tx, { ...context, rawRef: suggestion.model }, address, suggestion.value, {
        state: 'proposed'
      });
    });
  } catch (error) {
    if (!(error instanceof AttributeValueError)) throw error;
    throw new SuggestionFailedError(`The suggested value was refused: ${error.message}`);
  }
  return (await candidateAt(db, context, address))!;
};

/** Accepts or rejects what a provider proposed. */
export const reviewSuggestion = async (
  db: DatabaseAdapter,
  context: WriteContext,
  address: ValueAddress,
  decision: 'accept' | 'reject'
) =>
  db.core.transaction(async tx => {
    const candidate = await candidateAt(tx, context, address);
    if (!candidate) throw new SuggestionNotFoundError('Suggestion not found');
    if (candidate.state !== 'proposed') {
      throw new SuggestionStateError(`The suggestion is already ${candidate.state}`);
    }
    if (decision === 'reject') {
      await setValueState(tx, context, address, 'rejected');
    } else {
      // Written again, so that it is checked as any value is: it may no longer be allowed
      await setValue(tx, { ...context, rawRef: candidate.raw_ref }, address, candidate.value);
    }
    return (await candidateAt(tx, context, address))!;
  });
