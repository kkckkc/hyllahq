import type { Access } from '@hyllahq/api-types/permissions';
import { authorize, localesOf } from '@hyllahq/api-types/permissions';
import type {
  ChannelIssue,
  ChannelIssueGroup,
  ChannelIssuesFilter
} from '@hyllahq/api-types/readinessContract';
import type { DatabaseAdapter } from '../../db/database';
import type { TitleScope } from '../entities/db/entitiesDatabase';
import { reachedSearch } from '../entities/searchReach';
import { visibleTo } from '../workspace/recordAccess';
import type { IssueFilter, IssueGroupRow, IssueRow } from './db/readinessDatabase';

/** How many of the records that share an issue are named. */
const RECORDS_NAMED = 3;

/** What is asked of the issues of a channel, held to the records and values the user can read. */
export const issueFilterFor = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  channel: string,
  { severity, code, locale, attribute_id }: ChannelIssuesFilter
): Promise<IssueFilter> => ({
  channel,
  severity,
  code,
  locale,
  attribute_id,
  reach: (await reachedSearch(db, access, workspace, {})).value_reach
});

/** The titles and primary identifiers the user can read of the records. */
export const nameRecords = async (
  db: DatabaseAdapter,
  workspace: string,
  ids: Iterable<string>,
  { reach }: Pick<IssueFilter, 'reach'>,
  /** Where the titles are read for; anywhere when left out */
  scope?: TitleScope
) => {
  const unique = [...new Set(ids)];
  const readable = reach === undefined ? {} : { value_reach: reach };
  const [titles, identifiers] = await Promise.all([
    db.entities.entityTitles(workspace, unique, { ...readable, scope }),
    db.entities.primaryIdentifiersOf(workspace, unique, readable)
  ]);
  return (id: string) => ({
    id,
    title: titles.get(id) ?? null,
    identifier: identifiers.get(id) ?? null
  });
};

/** The titles of the archived components among the issues that the user can see. */
export const componentTitles = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  issues: readonly { component_id: string | null }[],
  filter: Pick<IssueFilter, 'reach'>
) => {
  const ids = [...new Set(issues.flatMap(issue => issue.component_id ?? []))];
  if (ids.length === 0) return () => null;
  const seen = await visibleTo(db, access, await db.entities.getEntities(workspace, ids));
  const nameOf = await nameRecords(
    db,
    workspace,
    seen.map(entity => entity.id),
    filter
  );
  return (id: string | null) => (id === null ? null : nameOf(id).title);
};

/** The names of the images the issues are about, by link. */
export const linkedAssetNames = async (
  db: DatabaseAdapter,
  workspace: string,
  issues: readonly { asset_link_id: string | null }[]
) => {
  const names = new Map<string, string>();
  for (const id of new Set(issues.flatMap(issue => issue.asset_link_id ?? []))) {
    const link = await db.assetLinks.getLink(workspace, id);
    const asset = link && (await db.assets.getAsset(workspace, link.asset_id));
    if (asset) names.set(id, asset.name);
  }
  return (id: string | null) => (id === null ? null : (names.get(id) ?? null));
};

/** The groups without what only one of their records has. */
export const describeGroups = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  rows: readonly IssueGroupRow[],
  filter: Pick<IssueFilter, 'reach'>
): Promise<ChannelIssueGroup[]> => {
  const titleOf = await componentTitles(
    db,
    access,
    workspace,
    rows.map(row => row.issue),
    filter
  );
  return rows.map(({ issue, records }) => {
    const { rejection, asset_link_id: _, asset_expires: __, ...shared } = issue;
    return {
      issue: { ...shared, component_title: titleOf(issue.component_id) },
      rejected_field: rejection?.field ?? null,
      records
    };
  });
};

/** What a page of the report shows of each issue besides the issue itself. */
export const describeIssues = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  rows: readonly IssueRow[],
  filter: Pick<IssueFilter, 'reach'>
): Promise<ChannelIssue[]> => {
  const productIds = [...new Set(rows.map(row => row.root_id))];
  const issues = rows.map(row => row.issue);
  const named = issues.flatMap(issue => issue.entity_ids.slice(0, RECORDS_NAMED));
  const [nameOf, titleOf, assetOf, products, memberships] = await Promise.all([
    nameRecords(db, workspace, [...productIds, ...named], filter),
    componentTitles(db, access, workspace, issues, filter),
    linkedAssetNames(db, workspace, issues),
    db.entities.getEntities(workspace, productIds),
    db.catalogs.listEffectiveForEntities(workspace, productIds)
  ]);
  const productOf = new Map(products.map(product => [product.id, product]));
  const catalogsOf = Map.groupBy(memberships, row => row.entity_id);
  // The product, or at least its values in some locale
  const canEditSome = (catalogs: string[]) =>
    authorize(access, 'data.edit', { catalogs }) ||
    localesOf(access, 'data.edit', { catalogs }).length > 0;
  return rows.flatMap(({ root_id, issue }) => {
    const product = productOf.get(root_id);
    // Deleted since the page was read
    if (product === undefined) return [];
    const { entity_type_id, family_id } = product;
    return [
      {
        issue: { ...issue, component_title: titleOf(issue.component_id) },
        product: { ...nameOf(root_id), entity_type_id, family_id },
        records: issue.entity_ids.slice(0, RECORDS_NAMED).map(nameOf),
        asset_name: assetOf(issue.asset_link_id),
        can_edit: canEditSome((catalogsOf.get(root_id) ?? []).map(row => row.catalog_code))
      }
    ];
  });
};
