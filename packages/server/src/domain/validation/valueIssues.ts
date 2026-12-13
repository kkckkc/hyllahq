import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import type { DatabaseAdapter } from '../../db/database';
import { type AttributeDefinition, parseAttributeValue } from '../attributes/attributeValues';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import type { ValueCandidateDb } from '../values/db/valuesDatabase';
import { uniqueConflict } from '../values/valueService';

/** The rules a stored value breaks: warnings, and rules tightened since it was saved. */
export const brokenRules = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  attribute: Pick<AttributeDb, 'id' | 'type' | 'config'>,
  candidate: Pick<ValueCandidateDb, 'value' | 'locale' | 'channel'>
) => {
  const messages: string[] = [];
  try {
    parseAttributeValue(
      { type: attribute.type, config: attribute.config } as AttributeDefinition,
      candidate.value,
      { previous: candidate.value, warnings: messages }
    );
    const conflict = await uniqueConflict(
      db,
      workspaceId,
      attribute,
      { entityId, locale: candidate.locale, channel: candidate.channel },
      candidate.value
    );
    if (conflict !== null) messages.push(conflict);
  } catch (error) {
    if (!(error instanceof AttributeValueError)) throw error;
    messages.push(error.message);
  }
  return messages;
};
