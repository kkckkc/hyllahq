import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import type { DatabaseAdapter } from '../../db/database';
import type { AttributeDb } from './db/attributesDatabase';
import { findServerAttributeType } from './serverAttributeTypes';

/** Parses settings against the type they are for. */
export const parseAttributeConfig = (
  type: string,
  config: unknown
): { config: Record<string, unknown> } | { problem: string } => {
  const definition = findAttributeType(type);
  if (!definition) return { problem: `The attribute type '${type}' is not installed` };
  const parsed = definition.configSchema.safeParse(config);
  return parsed.success
    ? { config: parsed.data as Record<string, unknown> }
    : { problem: parsed.error.issues.map(issue => issue.message).join('; ') };
};

/** Whether the settings refer to things that exist, such as the targets of a reference. */
export const attributeConfigProblem = async (
  db: DatabaseAdapter,
  workspace: string,
  type: string,
  config: Record<string, unknown>
) => findServerAttributeType(type)?.configProblem?.(db, workspace, config);

/** Guards changes that could invalidate or reinterpret values of the same type. */
export const attributeConfigChangeProblem = async (
  db: DatabaseAdapter,
  workspace: string,
  current: AttributeDb,
  next: Record<string, unknown>
) =>
  findAttributeType(current.type)?.configChangeProblem?.(current.config, next) ??
  (await attributeConfigProblem(db, workspace, current.type, next));
