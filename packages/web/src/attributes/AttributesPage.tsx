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
import { moveId } from '../entities/entityTypeDraft';
import { MoveButtons, MoveStatus } from '../lib/MoveButtons';
import { useRowMoves } from '../lib/useRowMoves';
import { useCan } from '../auth/workspaceAccess';
import { PageHeader } from '../routes/PageHeader';
import styles from './AttributesPage.module.css';
import { typeLabel } from '../i18n/labels';
import { OwnerBadge } from './OwnerBadge';
import { scopeLabel } from './scopeLabel';
import { variesByLabel } from './variesByLabel';
import { attributeGroupsQuery, attributesQuery, errorMessage } from './attributeQueries';
import { useReorderAttributes } from './useReorderAttributes';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const AttributeTable = ({
  attributes,
  groupLabels,
  canEdit,
  onReorder,
  onOpen
}: {
  attributes: Attribute[];
  groupLabels: Map<string, string>;
  canEdit: boolean;
  /** Called with the ids of all attributes in their new order; without it the order is fixed */
  onReorder?: ((ids: string[]) => void) | undefined;
  onOpen: (attribute: Attribute) => void;
}) => {
  const ids = attributes.map(attribute => attribute.id);
  const { container, status, moved } = useRowMoves(ids);
  return (
    <>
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
            {onReorder && <TableHead align="end">{t('attributes.order')}</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody ref={container}>
          {attributes.map((attribute, index) => (
            <TableRow
              key={attribute.id}
              data-move-id={attribute.id}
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
              {onReorder && (
                // The row opens the attribute, which a click beside a button should not
                <TableCell
                  align="end"
                  className={styles.order}
                  onClick={event => event.stopPropagation()}
                >
                  <MoveButtons
                    upLabel={t('attributes.moveAttributeUp', { attribute: attribute.label })}
                    downLabel={t('attributes.moveAttributeDown', { attribute: attribute.label })}
                    first={index === 0}
                    last={index === attributes.length - 1}
                    onMove={direction => {
                      const toIndex = index + (direction === 'up' ? -1 : 1);
                      moved(
                        attribute.id,
                        direction,
                        t('attributes.moved', {
                          attribute: attribute.label,
                          position: toIndex + 1,
                          total: attributes.length
                        })
                      );
                      onReorder(moveId(ids, attribute.id, toIndex));
                    }}
                  />
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {onReorder && <MoveStatus>{status}</MoveStatus>}
    </>
  );
};

/** The attributes of one group, or all of them when no group is given. */
export const AttributesPage = ({ groupId }: { groupId?: string }) => {
  const workspace = useWorkspaceId();
  const attributes = useQuery(attributesQuery(workspace));
  const groups = useQuery(attributeGroupsQuery(workspace));
  const navigate = useNavigate();
  const [filter, setFilter] = useState('');
  const canEdit = useCan('schema.edit');
  const reorder = useReorderAttributes();

  const groupList = groups.data ?? [];
  const groupLabels = new Map(groupList.map(group => [group.id, group.label]));
  const groupOrder = new Map(groupList.map((group, index) => [group.id, index]));

  const group = groupId === undefined ? null : groupList.find(g => g.id === groupId);
  const inScope = (attributes.data ?? []).filter(
    attribute => groupId === undefined || attribute.group_ids.includes(groupId)
  );

  // Those of one group in their own order. Otherwise grouped attributes first, in group order, then
  // the ungrouped ones
  const all =
    groupId !== undefined
      ? inScope
      : [...inScope].sort(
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

  // Only when all of the group is on the screen, as a move is relative to the rows next to it
  const canReorder =
    canEdit && group != null && group.scope.kind !== 'plugin' && !query && all.length > 1;

  const failure = attributes.error ?? groups.error ?? reorder.error;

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
          onReorder={canReorder ? ids => reorder.mutate({ groupId: group.id, ids }) : undefined}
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
