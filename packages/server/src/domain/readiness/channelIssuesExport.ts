import type { Access } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import type { AttributeDb } from '../attributes/db/attributesDatabase';
import type { ModelLabeller } from '../locales/modelLabels';
import { cell, exportHeaderOf } from '../audit/auditExport';
import { formatCsvRecord } from '../transfers/csv';
import { componentTitles, linkedAssetNames, nameRecords } from './channelIssues';
import type { IssueFilter, IssueRecordRow } from './db/readinessDatabase';

export const ISSUES_CONTENT_TYPE = 'text/csv';

export const issuesFileName = (channel: string, at = new Date()) =>
  `validation-${channel}-${at.toISOString().slice(0, 10)}.csv`;

const COLUMNS = [
  'product_id',
  'product_title',
  'record_id',
  'record_identifier',
  'record_title',
  'severity',
  'issue',
  'attribute',
  'attribute_label',
  'locale',
  'fallback_locale',
  'message',
  'rule',
  'asset',
  'asset_role',
  'asset_kind',
  'asset_status',
  'asset_required',
  'asset_found',
  'asset_expires',
  'archived_component',
  'channel_field',
  'channel_code',
  'reported_at'
] as const;

export const issuesHeader = exportHeaderOf(COLUMNS);

/** Writes the lines of a page of issues: one for each record that has an issue. */
export const createIssuesWriter = (
  access: Access,
  workspace: string,
  filter: IssueFilter,
  nameOfAttribute: ModelLabeller
) => {
  let attributes: Map<string, AttributeDb> | undefined;
  return async (db: DatabaseAdapter, rows: readonly IssueRecordRow[]) => {
    attributes ??= new Map(
      (await db.attributes.listAttributes(workspace, true)).map(attribute => [
        attribute.id,
        attribute
      ])
    );
    const issues = rows.map(row => row.issue);
    const nameOf = await nameRecords(
      db,
      workspace,
      rows.flatMap(row => [row.root_id, row.entity_id]),
      filter
    );
    const componentOf = await componentTitles(db, access, workspace, issues, filter);
    const assetOf = await linkedAssetNames(db, workspace, issues);
    let text = '';
    for (const { root_id, entity_id, issue } of rows) {
      const record = nameOf(entity_id);
      const attribute = attributes.get(issue.attribute_id ?? '');
      const line: Record<(typeof COLUMNS)[number], unknown> = {
        product_id: root_id,
        product_title: nameOf(root_id).title,
        record_id: entity_id,
        record_identifier: record.identifier,
        record_title: record.title,
        severity: issue.severity,
        issue: issue.code,
        attribute: attribute?.code,
        attribute_label: attribute && nameOfAttribute(attribute),
        locale: issue.locale,
        fallback_locale: issue.fallback_locale,
        message: issue.message,
        rule: issue.rule_name,
        asset: assetOf(issue.asset_link_id),
        asset_role: issue.asset_role,
        asset_kind: issue.asset_kind,
        asset_status: issue.asset_status,
        asset_required: issue.asset_required,
        asset_found: issue.asset_found,
        asset_expires: issue.asset_expires,
        archived_component: componentOf(issue.component_id) ?? issue.component_id,
        channel_field: issue.rejection?.field,
        channel_code: issue.rejection?.code,
        reported_at: issue.rejection?.created_at
      };
      text += formatCsvRecord(COLUMNS.map(column => cell(line[column])));
    }
    return text;
  };
};
