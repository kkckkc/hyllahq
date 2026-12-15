import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import type { DatabaseAdapter } from '../../db/database';
import { type AttributeDefinition, parseAttributeValue } from '../attributes/attributeValues';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import type { ValueCandidateDb } from '../values/db/valuesDatabase';
import { uniqueConflict } from '../values/valueService';

/**
 * The rules a stored value breaks, apart: errors, for which a value saved now would be refused
 * (rules tightened since it was saved, a duplicate of a unique value), and the rules of an
 * attribute whose rules only warn.
 */
export const ruleIssues = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  attribute: Pick<AttributeDb, 'id' | 'type' | 'config'>,
  candidate: Pick<ValueCandidateDb, 'value' | 'locale' | 'channel'>
) => {
  const errors: string[] = [];
  const broken: string[] = [];
  const warnsOnly = (attribute.config as { severity?: string } | null)?.severity === 'warning';
  try {
    parseAttributeValue(
      { type: attribute.type, config: attribute.config } as AttributeDefinition,
      candidate.value,
      { previous: candidate.value, warnings: broken }
    );
    const conflict = await uniqueConflict(
      db,
      workspaceId,
      attribute,
      { entityId, locale: candidate.locale, channel: candidate.channel },
      candidate.value
    );
    if (conflict !== null) errors.push(conflict);
  } catch (error) {
    if (!(error instanceof AttributeValueError)) throw error;
    errors.push(error.message);
  }
  return warnsOnly
    ? { errors, warnings: broken }
    : { errors: [...broken, ...errors], warnings: [] };
};

/** The rules a stored value breaks: warnings, and rules tightened since it was saved. */
export const brokenRules = async (
  db: DatabaseAdapter,
  workspaceId: string,
  entityId: string,
  attribute: Pick<AttributeDb, 'id' | 'type' | 'config'>,
  candidate: Pick<ValueCandidateDb, 'value' | 'locale' | 'channel'>
) => {
  const { errors, warnings } = await ruleIssues(db, workspaceId, entityId, attribute, candidate);
  return [...warnings, ...errors];
};
