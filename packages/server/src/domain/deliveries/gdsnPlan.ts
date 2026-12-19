import { createHash, randomUUID } from 'node:crypto';
import type { GdsnCommand } from '@hyllahq/api-types/gdsn';
import type { GdsnItemDb } from './db/deliveriesDatabase';
import type { GdsnItem } from './gdsnItem';

/** A package and all it holds, or a single item. */
export type GdsnNode = { item: GdsnItem; children: { quantity: number; node: GdsnNode }[] };

export type GdsnTransaction = {
  id: string;
  command: GdsnCommand;
  root: GdsnNode;
  /** Each item of the hierarchy once. */
  items: GdsnItem[];
};

const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, part) =>
    part && typeof part === 'object' && !Array.isArray(part)
      ? Object.fromEntries(Object.entries(part).sort(([a], [b]) => a.localeCompare(b)))
      : part
  );

export const hashOfItem = (item: GdsnItem) =>
  createHash('sha256').update(canonical(item)).digest('hex');

/** The hierarchy below an item. Links to items that are not at hand are left out. */
export const nodeOf = (
  item: GdsnItem,
  byId: ReadonlyMap<string, GdsnItem>,
  above: ReadonlySet<string> = new Set()
): GdsnNode => {
  const path = new Set(above).add(item.entity_id);
  return {
    item,
    children: item.children.flatMap(({ entity_id, quantity }) => {
      const child = byId.get(entity_id);
      return child && !path.has(entity_id) ? [{ quantity, node: nodeOf(child, byId, path) }] : [];
    })
  };
};

const itemsOf = (node: GdsnNode, found = new Map<string, GdsnItem>()): GdsnItem[] => {
  found.set(node.item.entity_id, node.item);
  for (const child of node.children) itemsOf(child.node, found);
  return [...found.values()];
};

/**
 * What to send of the sound items: each hierarchy that holds an item that is new, changed or
 * rejected. A hierarchy whose top has never been accepted is added, others are refreshed.
 */
export const planGdsnSend = (
  items: readonly GdsnItem[],
  sent: readonly GdsnItemDb[]
): GdsnTransaction[] => {
  const byId = new Map(items.map(item => [item.entity_id, item]));
  const held = new Set(items.flatMap(item => item.children.map(child => child.entity_id)));
  const known = new Map(sent.map(row => [row.entity_id, row]));
  const due = (item: GdsnItem) => {
    const row = known.get(item.entity_id);
    return row === undefined || row.status === 'rejected' || row.content_hash !== hashOfItem(item);
  };
  return items
    .filter(item => !held.has(item.entity_id))
    .flatMap(item => {
      const root = nodeOf(item, byId);
      const all = itemsOf(root);
      if (!all.some(due)) return [];
      const command = known.get(item.entity_id)?.accepted ? 'CHANGE_BY_REFRESH' : 'ADD';
      return [{ id: randomUUID(), command, root, items: all } satisfies GdsnTransaction];
    });
};

/** Refreshes each archived item with the day it stopped, as it was last sent. */
export const planGdsnDiscontinue = (
  sent: readonly GdsnItemDb[],
  archived: ReadonlySet<string>
): GdsnTransaction[] => {
  const byId = new Map(sent.map(row => [row.entity_id, row.data]));
  return sent
    .filter(row => archived.has(row.entity_id) && row.content_hash !== '')
    .map(row => ({
      id: randomUUID(),
      command: 'CHANGE_BY_REFRESH',
      root: nodeOf(row.data, byId),
      items: [row.data]
    }));
};
