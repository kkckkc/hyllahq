import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { Button } from '@hyllahq/components/Button';
import { Input } from '@hyllahq/components/Input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useCan } from '../auth/workspaceAccess';
import { PageHeader } from '../routes/PageHeader';
import styles from './AttributesPage.module.css';
import { typeLabel } from '../attributeTypes/registry';
import { scopeLabel } from './scopeLabel';
import { attributeGroupsQuery, attributesQuery, errorMessage } from './attributeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const AttributeTable = ({
  attributes,
  groupLabels,
  canEdit,
  onOpen
}: {
  attributes: Attribute[];
  groupLabels: Map<string, string>;
  canEdit: boolean;
  onOpen: (attribute: Attribute) => void;
}) => (
  <Table>
    <TableHeader>
      <TableRow>
        <TableHead>Attribute</TableHead>
        <TableHead>Type</TableHead>
        <TableHead>Group</TableHead>
        <TableHead>Scope</TableHead>
        <TableHead>Status</TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      {attributes.map(attribute => (
        <TableRow
          key={attribute.id}
          className={canEdit ? styles.row : undefined}
          onClick={canEdit ? () => onOpen(attribute) : undefined}
        >
          <TableCell>
            <span className={styles.name}>
              {canEdit ? (
                <button
                  type="button"
                  className={styles.link}
                  onClick={event => {
                    event.stopPropagation();
                    onOpen(attribute);
                  }}
                >
                  {attribute.label}
                </button>
              ) : (
                <span className={styles.label}>{attribute.label}</span>
              )}
              <code className={styles.code}>{attribute.code}</code>
            </span>
          </TableCell>
          <TableCell>{typeLabel(attribute.type)}</TableCell>
          <TableCell className={styles.muted}>
            {attribute.group_ids.length > 0
              ? attribute.group_ids.map(id => groupLabels.get(id) ?? '').join(', ')
              : '—'}
          </TableCell>
          <TableCell className={styles.muted}>{scopeLabel(attribute.scope)}</TableCell>
          <TableCell className={styles.muted}>{attribute.archived ? 'Archived' : ''}</TableCell>
        </TableRow>
      ))}
    </TableBody>
  </Table>
);

/** The attributes of one group, or all of them when no group is given. */
export const AttributesPage = ({ groupId }: { groupId?: string }) => {
  const workspace = useWorkspaceId();
  const attributes = useQuery(attributesQuery(workspace));
  const groups = useQuery(attributeGroupsQuery(workspace));
  const navigate = useNavigate();
  const [filter, setFilter] = useState('');
  const canEdit = useCan('schema.edit');

  const groupList = groups.data ?? [];
  const groupLabels = new Map(groupList.map(group => [group.id, group.label]));
  const groupOrder = new Map(groupList.map((group, index) => [group.id, index]));

  const group = groupId === undefined ? null : groupList.find(g => g.id === groupId);
  const inScope = (attributes.data ?? []).filter(
    attribute => groupId === undefined || attribute.group_ids.includes(groupId)
  );

  // Grouped attributes first, in group order, then the ungrouped ones
  const all = [...inScope].sort(
    (a, b) =>
      (groupOrder.get(a.group_ids[0] ?? '') ?? Number.MAX_SAFE_INTEGER) -
        (groupOrder.get(b.group_ids[0] ?? '') ?? Number.MAX_SAFE_INTEGER) ||
      a.sort_order - b.sort_order
  );
  const query = filter.trim().toLowerCase();
  const shown = query
    ? all.filter(
        attribute =>
          attribute.label.toLowerCase().includes(query) ||
          attribute.code.toLowerCase().includes(query)
      )
    : all;

  const failure = attributes.error ?? groups.error;

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={group ? 'Attribute group' : 'Model'}
        title={group?.label ?? 'Attributes'}
        subtitle={
          !attributes.data
            ? undefined
            : groupId === undefined
              ? `${attributes.data.length} attributes in ${groupList.length} groups`
              : `${inScope.length} attributes`
        }
      >
        <Input
          className={styles.filter}
          aria-label="Filter attributes"
          placeholder="Filter by name or code"
          value={filter}
          onChange={event => setFilter(event.target.value)}
        />
        {canEdit && group?.scope.kind !== 'plugin' && (
          <Button
            onClick={() =>
              navigate({
                to: '/$workspace/attributes/new',
                params: { workspace },
                search: groupId ? { group: groupId } : {}
              })
            }
          >
            New attribute
          </Button>
        )}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {groups.data && groupId !== undefined && !group && (
        <p className={styles.empty}>This attribute group does not exist.</p>
      )}
      {attributes.data && inScope.length === 0 && (groupId === undefined || group) && (
        <p className={styles.empty}>
          {groupId === undefined ? 'No attributes yet.' : 'No attributes in this group yet.'}
          {canEdit ? ' Create the first one to get started.' : ''}
        </p>
      )}
      {shown.length > 0 && (
        <AttributeTable
          attributes={shown}
          groupLabels={groupLabels}
          canEdit={canEdit}
          onOpen={attribute =>
            navigate({
              to: '/$workspace/attributes/$attributeId/edit',
              params: { workspace, attributeId: attribute.id },
              search: groupId ? { group: groupId } : {}
            })
          }
        />
      )}
      {query && shown.length === 0 && all.length > 0 && (
        <p className={styles.empty}>No attributes match.</p>
      )}
    </div>
  );
};
