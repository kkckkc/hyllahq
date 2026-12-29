import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { ChannelDb } from '../locales/db/localesDatabase';
import type { CatalogDb } from '../catalogs/db/catalogsDatabase';
import type { CategoryDb } from '../categories/db/categoriesDatabase';
import type { RuleDb } from '../rules/db/rulesDatabase';

/** What holds the records that conditions match: a catalog, a category, or a channel they narrow. */
export type Filled =
  | { kind: 'catalog'; catalog: CatalogDb }
  | { kind: 'category'; category: CategoryDb }
  | { kind: 'channel'; channel: ChannelDb };

type Node = Filled & {
  asks: readonly string[];
  /** What it asks for only because a rule sets defaults there, which its conditions look at */
  byDefaults: readonly string[];
};

type CatalogDefaults = Pick<RuleDb, 'entity_type_id' | 'definition'>;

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

type SmartOrCatalogCriterion = { entity_type_id: string; record_filter: RecordFilter };

/** The active rules that write defaults for catalogs. */
const listCatalogDefaults = async (db: DatabaseAdapter, workspace: string) =>
  (await db.rules.listRules(workspace)).filter(
    ({ status, definition }) => status === 'active' && definition.catalogs !== undefined
  );

/**
 * The catalogs whose defaults a filter on records of a type looks at: a value is only there while
 * the record is in the catalog, so the filter depends on what is in it.
 */
export const defaultsLookedAt = (
  type: string,
  { conditions }: RecordFilter,
  rules: readonly CatalogDefaults[],
  /** The catalog of each channel, or null */
  channelCatalogs: ReadonlyMap<string, string | null>
): string[] => {
  const written = rules.flatMap(({ entity_type_id, definition: { catalogs = [], actions } }) =>
    entity_type_id === type
      ? actions.flatMap(({ attribute_id }) => catalogs.map(catalog => ({ catalog, attribute_id })))
      : []
  );
  const looksAt = (
    condition: RecordFilter['conditions'][number],
    { catalog, attribute_id }: (typeof written)[number]
  ) => {
    switch (condition.field) {
      case 'attribute':
        return (
          condition.attribute_id === attribute_id &&
          // Without a channel, the value of any catalog counts
          (condition.channel === undefined || channelCatalogs.get(condition.channel) === catalog)
        );
      case 'completeness':
        return channelCatalogs.get(condition.channel) === catalog;
      case 'text':
        return true;
      default:
        return false;
    }
  };
  return [
    ...new Set(
      conditions.flatMap(condition =>
        written.filter(one => looksAt(condition, one)).map(({ catalog }) => catalog)
      )
    )
  ];
};

const loadGraph = async (
  db: DatabaseAdapter,
  workspace: string,
  givenDefaults?: readonly CatalogDefaults[]
) => {
  const defaults = givenDefaults ?? (await listCatalogDefaults(db, workspace));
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
  const dependenciesOf = (criteria: readonly SmartOrCatalogCriterion[]) => {
    const asks = criteria.flatMap(one => asksOf(one.record_filter));
    const looked = criteria.flatMap(one =>
      defaultsLookedAt(one.entity_type_id, one.record_filter, defaults, channelCatalogs)
    );
    const byDefaults = looked.map(catalogKey).filter(key => !asks.includes(key));
    return { asks: [...asks, ...byDefaults], byDefaults };
  };
  for (const catalog of catalogs) {
    nodes.set(catalogKey(catalog.code), {
      kind: 'catalog',
      catalog,
      ...dependenciesOf(catalog.criteria ?? [])
    });
  }
  for (const channel of narrowed) {
    nodes.set(channelKey(channel.code), {
      kind: 'channel',
      channel,
      ...dependenciesOf(channel.criteria ?? [])
    });
  }
  for (const category of categories) {
    nodes.set(categoryKey(category.id), {
      kind: 'category',
      category,
      ...dependenciesOf(category.rule === null ? [] : [category.rule])
    });
  }
  return {
    nodes,
    ...dependencyOrder(new Map([...nodes].map(([key, { asks }]) => [key, asks] as const)))
  };
};

/**
 * The label of a catalog that the rule sets defaults for and whose conditions, or those of what they
 * ask for, look at these; null when there is none. Records would keep entering and leaving it.
 */
export const catalogFollowingDefaults = async (
  db: DatabaseAdapter,
  rule: RuleDb
): Promise<string | null> => {
  const others = (await listCatalogDefaults(db, rule.workspace_id)).filter(
    ({ id }) => id !== rule.id
  );
  const { nodes } = await loadGraph(db, rule.workspace_id, [...others, rule]);
  for (const code of rule.definition.catalogs ?? []) {
    const start = catalogKey(code);
    // A set also visits what is added to it while it is iterated
    const reached = new Set(nodes.get(start)?.asks);
    for (const key of reached) {
      const node = nodes.get(key);
      if (key === start && node?.kind === 'catalog') return node.catalog.label;
      for (const asked of node?.asks ?? []) reached.add(asked);
    }
  }
  return null;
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
  const throughDefaults = cycle.some((key, index) =>
    nodes.get(key)!.byDefaults.includes(cycle[(index + 1) % cycle.length]!)
  );
  if (throughDefaults) {
    const catalog = cycle
      .map(key => nodes.get(key)!)
      .find(node => node.kind === 'catalog')!.catalog;
    throw new ORPCError('CONFLICT', {
      message: `The conditions look at a value that a rule sets by default for the catalog '${catalog.label}', so records would keep entering and leaving it`
    });
  }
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
