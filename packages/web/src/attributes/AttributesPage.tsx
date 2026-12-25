import { t } from '../i18n/i18n';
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
import { typeLabel } from '../i18n/labels';
import { OwnerBadge } from './OwnerBadge';
import { scopeLabel } from './scopeLabel';
import { variesByLabel } from './variesByLabel';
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
        <TableHead>{t('common.attribute')}</TableHead>
        <TableHead>{t('common.type')}</TableHead>
        <TableHead>{t('attributes.group')}</TableHead>
        <TableHead>{t('attributes.variesBy')}</TableHead>
        <TableHead>{t('common.scope2')}</TableHead>
        <TableHead>{t('attributes.owner')}</TableHead>
        <TableHead>{t('common.status')}</TableHead>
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
          <TableCell className={styles.muted}>{variesByLabel(attribute)}</TableCell>
          <TableCell className={styles.muted}>{scopeLabel(attribute.scope)}</TableCell>
          <TableCell>
            <OwnerBadge sources={attribute.sources} />
          </TableCell>
          <TableCell className={styles.muted}>
            {attribute.archived ? t('attributes.archived') : t('common.status_active')}
          </TableCell>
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
        eyebrow={group ? t('attributes.attributeGroup') : t('common.model')}
        title={group?.label ?? t('common.attributes')}
        subtitle={
          !attributes.data
            ? undefined
            : groupId === undefined
              ? t('attributes.attributesInGroups', {
                  total: attributes.data.length,
                  total2: groupList.length
                })
              : t('attributes.attributes2', { total: inScope.length })
        }
      >
        <Input
          className={styles.filter}
          aria-label={t('attributes.filterAttributes')}
          placeholder={t('attributes.filterByNameOrCode')}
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
            {t('common.newAttribute')}
          </Button>
        )}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {groups.data && groupId !== undefined && !group && (
        <p className={styles.empty}>{t('attributes.thisAttributeGroupDoesNot')}</p>
      )}
      {attributes.data && inScope.length === 0 && (groupId === undefined || group) && (
        <p className={styles.empty}>
          {groupId === undefined
            ? t('common.noAttributesYet')
            : t('attributes.noAttributesInThisGroup')}
          {canEdit ? t('attributes.createTheFirstOneTo') : ''}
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
        <p className={styles.empty}>{t('attributes.noAttributesMatch')}</p>
      )}
    </div>
  );
};
