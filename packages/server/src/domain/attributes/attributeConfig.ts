import type { DatabaseAdapter } from '../../db/database';
import type { AttributeDb } from './db/attributesDatabase';

type Column = { code: string; kind: string };
const columnsOf = (config: Record<string, unknown>) => (config['columns'] ?? []) as Column[];

type Option = { code: string };
const optionsOf = (config: Record<string, unknown>) => (config['options'] ?? []) as Option[];

/** The entity types an entity reference may point to must exist. */
export const unknownEntityTypeProblem = async (
  db: DatabaseAdapter,
  workspace: string,
  type: string,
  config: Record<string, unknown>
) => {
  if (type !== 'entity_reference') return;
  for (const code of config['entity_types'] as string[]) {
    if (!(await db.entities.getEntityTypeByCode(workspace, code))) {
      return `Entity type '${code}' not found`;
    }
  }
};

/** Guards changes that could invalidate or reinterpret values of the same type. */
export const attributeConfigChangeProblem = async (
  db: DatabaseAdapter,
  workspace: string,
  current: AttributeDb,
  next: Record<string, unknown>
) => {
  if (current.type === 'select' || current.type === 'multi_select') {
    const kept = new Set(optionsOf(next).map(option => option.code));
    const removed = optionsOf(current.config).filter(option => !kept.has(option.code));
    if (removed.length > 0) {
      return `Options cannot be removed, retire them instead: ${removed.map(o => o.code).join(', ')}`;
    }
  }
  if (current.type === 'measurement' && next['family'] !== current.config['family']) {
    return 'The unit family cannot be changed';
  }
  if (current.type === 'table') {
    const kept = new Map(columnsOf(next).map(column => [column.code, column.kind]));
    for (const column of columnsOf(current.config)) {
      if (!kept.has(column.code)) return `Column '${column.code}' cannot be removed`;
      if (kept.get(column.code) !== column.kind) {
        return `The kind of column '${column.code}' cannot be changed`;
      }
    }
  }
  if (current.type === 'entity_reference' && next['multiple'] !== current.config['multiple']) {
    return 'Whether several entities can be linked cannot be changed';
  }
  return unknownEntityTypeProblem(db, workspace, current.type, next);
};
