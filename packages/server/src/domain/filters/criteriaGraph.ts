import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { ChannelDb } from '../locales/db/localesDatabase';
import type { CatalogDb } from '../catalogs/db/catalogsDatabase';
import type { CategoryDb } from '../categories/db/categoriesDatabase';

/** What holds the records that conditions match: a catalog, a category, or a channel they narrow. */
export type Filled =
  | { kind: 'catalog'; catalog: CatalogDb }
  | { kind: 'category'; category: CategoryDb }
  | { kind: 'channel'; channel: ChannelDb };

type Node = Filled & { asks: readonly string[] };

const catalogKey = (code: string) => `catalog:${code}`;
const channelKey = (code: string) => `channel:${code}`;
const categoryKey = (id: string) => `category:${id}`;

/**
 * The keys with each after those it asks for, and the first circle there is among them. What is
 * asked for without being a key itself does not depend on anything.
 */
export const dependencyOrder = (asks: ReadonlyMap<string, readonly string[]>) => {
  const order: string[] = [];
  const done = new Set<string>();
  const path: string[] = [];
  let cycle: string[] | null = null;
  const visit = (key: string) => {
    const asked = asks.get(key);
    if (asked === undefined || done.has(key)) return;
    const start = path.indexOf(key);
    if (start !== -1) {
      cycle ??= path.slice(start);
      return;
    }
    path.push(key);
    for (const one of asked) visit(one);
    path.pop();
    done.add(key);
    order.push(key);
  };
  for (const key of asks.keys()) visit(key);
  return { order, cycle: cycle as string[] | null };
};

const loadGraph = async (db: DatabaseAdapter, workspace: string) => {
  const [catalogs, categories, channels] = await Promise.all([
    db.catalogs.listRuleCatalogs(workspace),
    db.categories.listSmartCategories(workspace),
    db.locales.listChannels(workspace)
  ]);
  const nodes = new Map<string, Node>();
  const channelCatalogs = new Map(channels.map(one => [one.code, one.catalog_code]));
  const narrowed = channels.filter(one => one.criteria);
  const smartIds = new Set(categories.map(one => one.id));
  const parents = new Map<string, string | null>();
  // Categories cannot ask for categories
  if (catalogs.length > 0 || narrowed.length > 0) {
    for (const tree of new Set(categories.map(one => one.tree_code))) {
      for (const { id, parent_id } of await db.categories.listCategories(workspace, tree)) {
        parents.set(id, parent_id);
      }
    }
  }
  /** The smart categories that are one of these or below one */
  const smartWithin = (ids: readonly string[]) => {
    const asked = new Set(ids);
    return [...smartIds].filter(id => {
      const seen = new Set<string>();
      let current: string | null = id;
      while (current !== null && !seen.has(current)) {
        if (asked.has(current)) return true;
        seen.add(current);
        current = parents.get(current) ?? null;
      }
      return false;
    });
  };
  const asksOf = ({ conditions }: RecordFilter) =>
    conditions.flatMap(condition => {
      switch (condition.field) {
        case 'catalog':
          return condition.values.map(catalogKey);
        case 'channel': {
          const catalog = channelCatalogs.get(condition.channel) ?? null;
          return [
            channelKey(condition.channel),
            ...(catalog === null ? [] : [catalogKey(catalog)])
          ];
        }
        case 'category':
          return smartWithin(condition.values).map(categoryKey);
        case 'uncategorized':
          return categories
            .filter(one => one.tree_code === condition.tree)
            .map(one => categoryKey(one.id));
        default:
          return [];
      }
    });
  for (const catalog of catalogs) {
    nodes.set(catalogKey(catalog.code), {
      kind: 'catalog',
      catalog,
      asks: (catalog.criteria ?? []).flatMap(one => asksOf(one.record_filter))
    });
  }
  for (const channel of narrowed) {
    nodes.set(channelKey(channel.code), {
      kind: 'channel',
      channel,
      asks: (channel.criteria ?? []).flatMap(one => asksOf(one.record_filter))
    });
  }
  for (const category of categories) {
    nodes.set(categoryKey(category.id), {
      kind: 'category',
      category,
      asks: category.rule === null ? [] : asksOf(category.rule.record_filter)
    });
  }
  return {
    nodes,
    ...dependencyOrder(new Map([...nodes].map(([key, { asks }]) => [key, asks] as const)))
  };
};

/** What conditions fill in the workspace, each after what its conditions ask for. */
export const listFilled = async (db: DatabaseAdapter, workspace: string): Promise<Filled[]> => {
  const { nodes, order } = await loadGraph(db, workspace);
  return order.map(key => nodes.get(key)!);
};

/**
 * Refuses conditions of catalogs, channels and smart categories that lead back to themselves, as then nobody
 * could tell what is in them. Call in the transaction, after the write that could have caused it.
 */
export const requireNoCycle = async (tx: DatabaseAdapter, workspace: string) => {
  const { nodes, cycle } = await loadGraph(tx, workspace);
  if (cycle === null) return;
  const names = cycle.map(key => {
    const node = nodes.get(key)!;
    const label =
      node.kind === 'catalog'
        ? node.catalog.label
        : node.kind === 'channel'
          ? node.channel.label
          : node.category.label;
    return `the ${node.kind} '${label}'`;
  });
  throw new ORPCError('CONFLICT', {
    message:
      names.length === 1
        ? `The conditions of ${names[0]} ask for itself`
        : `Conditions cannot depend on each other in a circle: ${[...names, names[0]].join(' asks for ')}`
  });
};
