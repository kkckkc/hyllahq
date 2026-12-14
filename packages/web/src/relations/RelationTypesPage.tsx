import { t } from '../i18n/i18n';
import { Button } from '@hyllahq/components/Button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import type { RelationType } from '@hyllahq/api-types/relationsContract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import { relationTypesQuery } from './relationQueries';
import { RelationTypeDialog } from './RelationTypeDialog';
import styles from './RelationTypesPage.module.css';
import { describeEntityTypes, describeFields } from './relationTypeDraft';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

type Dialogs = { type: RelationType | null } | null;

export const RelationTypesPage = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const types = useQuery(relationTypesQuery(workspace));
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const [dialog, setDialog] = useState<Dialogs>(null);
  const canEdit = useCan('schema.edit');

  const remove = useMutation({
    mutationFn: (code: string) => api.relationTypes.delete({ workspace, type: code }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['relationTypes'] })
  });

  const failure = types.error ?? entityTypes.error ?? remove.error;
  const typeList = types.data ?? [];

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.model')}
        title={t('common.relationTypes')}
        subtitle={types.data ? t('relations.types', { count: types.data.length }) : undefined}
      >
        {canEdit && (
          <Button onClick={() => setDialog({ type: null })}>
            {t('relations.newRelationType')}
          </Button>
        )}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {types.data?.length === 0 && (
        <p className={styles.muted}>{t('relations.noRelationTypesYetCreate')}</p>
      )}
      {typeList.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('common.type')}</TableHead>
              <TableHead>{t('common.source')}</TableHead>
              <TableHead>{t('relations.target')}</TableHead>
              <TableHead>{t('common.attributes')}</TableHead>
              <TableHead>{t('common.rules')}</TableHead>
              {canEdit && <TableHead />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {typeList.map(type => (
              <TableRow key={type.code}>
                <TableCell>
                  <span className={styles.name}>
                    {type.label}
                    <code className={styles.code}>{type.code}</code>
                  </span>
                </TableCell>
                <TableCell>
                  {type.source_label}
                  <br />
                  <span className={styles.muted}>
                    {describeEntityTypes(type.source_entity_types)}
                  </span>
                </TableCell>
                <TableCell>
                  {type.target_label}
                  <br />
                  <span className={styles.muted}>
                    {describeEntityTypes(type.target_entity_types)}
                  </span>
                </TableCell>
                <TableCell>{describeFields(type.fields)}</TableCell>
                <TableCell>
                  {[
                    type.unique_endpoint_pair && t('relations.uniquePair'),
                    type.acyclic && t('relations.noCycles')
                  ]
                    .filter(Boolean)
                    .join(', ') || t('common.none')}
                </TableCell>
                {canEdit && (
                  <TableCell>
                    <span className={styles.actions}>
                      <Button
                        variant="ghost"
                        tone="neutral"
                        size="sm"
                        onClick={() => setDialog({ type })}
                      >
                        {t('common.edit')}
                      </Button>
                      <Button
                        variant="ghost"
                        tone="danger"
                        size="sm"
                        onClick={() => remove.mutate(type.code)}
                      >
                        {t('common.delete')}
                      </Button>
                    </span>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {dialog && (
        <RelationTypeDialog
          key={dialog.type?.code ?? 'new'}
          type={dialog.type}
          entityTypes={entityTypes.data ?? []}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
};
