/** The part of a link that resolution looks at. */
export type ResolvableLink = {
  id: string;
  entity_id: string;
  role_code: string;
};

export type ResolveAssetsRequest<L extends ResolvableLink = ResolvableLink> = {
  /** The record first, then its parent, up to the root. */
  chain: readonly string[];
  /** The links on any record in the chain, each record's in the order they are shown. */
  links: readonly L[];
  /** The links that records in the chain hide for themselves and what is below them. */
  hidden: readonly { entity_id: string; link_id: string }[];
  /** The roles that allow one link per level, such as the main image. */
  singleRoles: ReadonlySet<string>;
};

export type ResolvedLink<L extends ResolvableLink = ResolvableLink> = {
  link: L;
  /** How many levels up the link is: 0 for the record's own. */
  depth: number;
  /** The record itself hides the link. */
  hidden_here: boolean;
  /** A record above it hides the link; it can only be shown again there. */
  hidden_above: boolean;
  /** Whether the record has the asset, which is not so when it is hidden or, in a single role, outranked. */
  effective: boolean;
};

/**
 * The one place that decides which assets a record has. Links are inherited down the chain, as
 * values are, and never copied: a link on a level is the record's own when it is on the record,
 * and inherited when it is on an ancestor. A record can hide an inherited link for itself and
 * everything below it. In a role that allows one link per level the nearest level with a link that
 * is not hidden wins, so a level without a main image of its own gets the nearest ancestor's;
 * other roles collect the links of every level, the record's own first. Returns every link of the
 * chain with its state, own links first, then those of each ancestor in turn.
 */
export const resolveAssets = <L extends ResolvableLink>({
  chain,
  links,
  hidden,
  singleRoles
}: ResolveAssetsRequest<L>): ResolvedLink<L>[] => {
  const depthOf = new Map(chain.map((id, depth) => [id, depth]));
  const hides = new Map<string, number[]>();
  for (const { entity_id, link_id } of hidden) {
    const depth = depthOf.get(entity_id);
    if (depth === undefined) continue;
    hides.set(link_id, [...(hides.get(link_id) ?? []), depth]);
  }

  const resolved = links
    .flatMap(link => {
      const depth = depthOf.get(link.entity_id);
      return depth === undefined ? [] : [{ link, depth }];
    })
    .toSorted((a, b) => a.depth - b.depth)
    .map(({ link, depth }) => {
      // Only a record below the link's own can hide it
      const hiding = (hides.get(link.id) ?? []).filter(at => at < depth);
      const hidden_here = hiding.includes(0);
      const hidden_above = hiding.some(at => at > 0);
      return {
        link,
        depth,
        hidden_here,
        hidden_above,
        effective: !hidden_here && !hidden_above
      };
    });

  const taken = new Set<string>();
  for (const entry of resolved) {
    if (!entry.effective || !singleRoles.has(entry.link.role_code)) continue;
    if (taken.has(entry.link.role_code)) entry.effective = false;
    else taken.add(entry.link.role_code);
  }
  return resolved;
};
