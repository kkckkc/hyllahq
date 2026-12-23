import type { DatabaseAdapter } from '../../db/database';
import { setAsideOutranking } from '../values/setAside';
import { scopeOfAddress } from '../values/valueScope';
import { readValues, setValue, type ValueAddress, type WriteContext } from '../values/valueService';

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
 * Writes an accepted value as that of `ai:<provider>`. A value set by hand or accepted from
 * another provider that would still be shown is set aside, as accepting an upstream value does;
 * a value of a rule or an import with precedence stands, and `blocked` is thrown.
 */
export const writeSuggestedValue = async (
  tx: DatabaseAdapter,
  context: WriteContext,
  address: ValueAddress,
  value: unknown,
  blocked: (message: string) => Error
) => {
  await setAsideOutranking(tx, context, address, value, source =>
    blocked(`The value of '${source}' has precedence and would still be shown`)
  );
  await setValue(tx, context, address, value);
};
