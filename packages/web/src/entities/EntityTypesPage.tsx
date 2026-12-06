import type { EntityType } from '@hyllahq/api-types/entityTypesContract';
import { Button } from '@hyllahq/components/Button';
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
import { attributeGroupsQuery, errorMessage } from '../attributes/attributeQueries';
import { currentUserQuery } from '../auth/session';
import { PageHeader } from '../routes/PageHeader';
import { EntityTypeDialog } from './EntityTypeDialog';
import { entityTypesQuery } from './entityTypeQueries';
import styles from './EntityTypesPage.module.css';
import { FamiliesDialog } from './FamiliesDialog';

type Dialogs =
  | { kind: 'type'; entityType: EntityType | null }
  | { kind: 'families'; entityType: EntityType }
  | null;

export const EntityTypesPage = () => {
  const { data: user } = useQuery(currentUserQuery);
  const entityTypes = useQuery(entityTypesQuery);
  const groups = useQuery(attributeGroupsQuery);
  const [dialog, setDialog] = useState<Dialogs>(null);
  const canEdit = user?.is_admin === true;

  const groupList = groups.data ?? [];
  const groupLabels = new Map(groupList.map(group => [group.id, group.label]));
  const failure = entityTypes.error ?? groups.error;

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Model"
        title="Entity types"
        subtitle={entityTypes.data ? `${entityTypes.data.length} entity types` : undefined}
      >
        {canEdit && (
          <Button onClick={() => setDialog({ kind: 'type', entityType: null })}>
            New entity type
          </Button>
        )}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {entityTypes.data?.length === 0 && <p className={styles.muted}>No entity types yet.</p>}
      {(entityTypes.data?.length ?? 0) > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Entity type</TableHead>
              <TableHead>Base groups</TableHead>
              <TableHead>Source</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {entityTypes.data?.map(entityType => (
              <TableRow key={entityType.id}>
                <TableCell>
                  <span className={styles.name}>
                    <button
                      type="button"
                      className={styles.link}
                      onClick={() => setDialog({ kind: 'type', entityType })}
                    >
                      {entityType.label}
                    </button>
                    <code className={styles.code}>{entityType.code}</code>
                  </span>
                </TableCell>
                <TableCell className={styles.muted}>
                  {entityType.base_group_ids.map(id => groupLabels.get(id) ?? '').join(', ') || '—'}
                </TableCell>
                <TableCell className={styles.muted}>{entityType.plugin ?? 'Custom'}</TableCell>
                <TableCell>
                  <Button
                    variant="ghost"
                    tone="neutral"
                    size="sm"
                    onClick={() => setDialog({ kind: 'families', entityType })}
                  >
                    Families
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {dialog?.kind === 'type' && (
        <EntityTypeDialog
          key={dialog.entityType?.id ?? 'new'}
          entityType={dialog.entityType}
          groups={groupList}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'families' && (
        <FamiliesDialog
          key={dialog.entityType.id}
          entityType={dialog.entityType}
          groups={groupList}
          canEdit={canEdit}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
};
