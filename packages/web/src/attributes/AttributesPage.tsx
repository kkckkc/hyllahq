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
import { useState } from 'react';
import { currentUserQuery } from '../auth/session';
import { PageHeader } from '../routes/PageHeader';
import { AttributeDialog } from './AttributeDialog';
import styles from './AttributesPage.module.css';
import { typeLabels } from './attributeDraft';
import { scopeLabel } from './scopeLabel';
import { attributeGroupsQuery, attributesQuery, errorMessage } from './attributeQueries';
import { GroupsDialog } from './GroupsDialog';

type Dialogs = { kind: 'attribute'; attribute: Attribute | null } | { kind: 'groups' } | null;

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
          <TableCell>{typeLabels[attribute.type]}</TableCell>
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

export const AttributesPage = () => {
  const { data: user } = useQuery(currentUserQuery);
  const attributes = useQuery(attributesQuery);
  const groups = useQuery(attributeGroupsQuery);
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [filter, setFilter] = useState('');
  const canEdit = user?.is_admin === true;

  const groupList = groups.data ?? [];
  const groupLabels = new Map(groupList.map(group => [group.id, group.label]));
  const groupOrder = new Map(groupList.map((group, index) => [group.id, index]));

  // Grouped attributes first, in group order, then the ungrouped ones
  const all = [...(attributes.data ?? [])].sort(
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
        eyebrow="Model"
        title="Attributes"
        subtitle={
          attributes.data
            ? `${attributes.data.length} attributes in ${groupList.length} groups`
            : undefined
        }
      >
        <Input
          className={styles.filter}
          aria-label="Filter attributes"
          placeholder="Filter by name or code"
          value={filter}
          onChange={event => setFilter(event.target.value)}
        />
        {canEdit && (
          <>
            <Button variant="outline" tone="neutral" onClick={() => setDialog({ kind: 'groups' })}>
              Groups
            </Button>
            <Button onClick={() => setDialog({ kind: 'attribute', attribute: null })}>
              New attribute
            </Button>
          </>
        )}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {attributes.data?.length === 0 && (
        <p className={styles.empty}>
          No attributes yet.{canEdit ? ' Create the first one to get started.' : ''}
        </p>
      )}
      {shown.length > 0 && (
        <AttributeTable
          attributes={shown}
          groupLabels={groupLabels}
          canEdit={canEdit}
          onOpen={attribute => setDialog({ kind: 'attribute', attribute })}
        />
      )}
      {query && shown.length === 0 && all.length > 0 && (
        <p className={styles.empty}>No attributes match.</p>
      )}
      {dialog?.kind === 'attribute' && (
        <AttributeDialog
          // A fresh form for each attribute
          key={dialog.attribute?.id ?? 'new'}
          attribute={dialog.attribute}
          groups={groupList}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'groups' && (
        <GroupsDialog groups={groupList} onClose={() => setDialog(null)} />
      )}
    </div>
  );
};
