import type { RelationField } from '@hyllahq/api-types/relationsContract';
import type { RelationData } from './db/relationsDatabase';

/** The first problem with the data for the fields, or null when it is valid. */
export const validateRelationData = (
  fields: readonly RelationField[],
  data: RelationData
): string | null => {
  const known = new Map(fields.map(field => [field.key, field]));
  for (const key of Object.keys(data)) {
    if (!known.has(key)) return `Unknown field '${key}'`;
  }
  for (const field of fields) {
    const value = data[field.key];
    if (value === undefined) {
      if (field.required) return `Field '${field.key}' is required`;
      continue;
    }
    switch (field.kind) {
      case 'integer':
      case 'decimal':
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          return `Field '${field.key}' must be a number`;
        }
        if (field.kind === 'integer' && !Number.isInteger(value)) {
          return `Field '${field.key}' must be a whole number`;
        }
        if (field.min !== undefined && value < field.min) {
          return `Field '${field.key}' must be at least ${field.min}`;
        }
        break;
      case 'text':
        if (typeof value !== 'string') return `Field '${field.key}' must be text`;
        break;
      case 'boolean':
        if (typeof value !== 'boolean') return `Field '${field.key}' must be true or false`;
        break;
    }
  }
  return null;
};

/** Whether an entity type is allowed at an end; an empty list allows every type. */
export const isEntityTypeAllowed = (allowed: readonly string[], entityTypeCode: string) =>
  allowed.length === 0 || allowed.includes(entityTypeCode);

type Edge = { source_entity_id: string; target_entity_id: string };

/**
 * Whether adding the edge `source -> target` would make a cycle among the existing edges, that is,
 * whether `source` can already be reached from `target`.
 */
export const wouldCreateRelationCycle = (
  edges: readonly Edge[],
  source: string,
  target: string
): boolean => {
  const targetsOf = new Map<string, string[]>();
  for (const edge of edges) {
    const list = targetsOf.get(edge.source_entity_id) ?? [];
    list.push(edge.target_entity_id);
    targetsOf.set(edge.source_entity_id, list);
  }
  const seen = new Set<string>();
  const stack = [target];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    if (current === source) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    stack.push(...(targetsOf.get(current) ?? []));
  }
  return false;
};

/** Whether the edges form a cycle: some are left when entities nothing points to are taken away. */
export const hasRelationCycle = (edges: readonly Edge[]): boolean => {
  const targetsOf = new Map<string, string[]>();
  const incoming = new Map<string, number>();
  for (const { source_entity_id: source, target_entity_id: target } of edges) {
    const targets = targetsOf.get(source);
    if (targets) targets.push(target);
    else targetsOf.set(source, [target]);
    incoming.set(target, (incoming.get(target) ?? 0) + 1);
  }
  const free = [...targetsOf.keys()].filter(id => !incoming.has(id));
  let removed = 0;
  for (let id = free.pop(); id !== undefined; id = free.pop()) {
    for (const target of targetsOf.get(id) ?? []) {
      removed += 1;
      const left = (incoming.get(target) ?? 0) - 1;
      incoming.set(target, left);
      if (left === 0) free.push(target);
    }
  }
  return removed < edges.length;
};
