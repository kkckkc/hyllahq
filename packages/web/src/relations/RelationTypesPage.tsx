import { t } from '../i18n/i18n';
import { Button } from '@hyllahq/components/Button';
import { MoreIcon, TrashIcon } from '@hyllahq/components/icons';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@hyllahq/components/Menu';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import { relationTypesQuery } from './relationQueries';
import styles from './RelationTypesPage.module.css';
import { describeEntityTypes, describeFields } from './relationTypeDraft';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

export const RelationTypesPage = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const types = useQuery(relationTypesQuery(workspace));
  const navigate = useNavigate();
  const canEdit = useCan('schema.edit');

  const remove = useMutation({
    mutationFn: (code: string) => api.relationTypes.delete({ workspace, type: code }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['relationTypes'] })
  });

  const failure = types.error ?? remove.error;
  const typeList = types.data ?? [];

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.model')}
        title={t('common.relationTypes')}
        subtitle={types.data ? t('relations.types', { count: types.data.length }) : undefined}
      >
        {canEdit && (
          <Button
            onClick={() =>
              navigate({ to: '/$workspace/relation-types/new', params: { workspace } })
            }
          >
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
                    {canEdit ? (
                      <Link
                        to="/$workspace/relation-types/$code/edit"
                        params={{ workspace, code: type.code }}
                        className={styles.link}
                      >
                        {type.label}
                      </Link>
                    ) : (
                      type.label
                    )}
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
                      <Menu>
                        <MenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              tone="neutral"
                              size="sm"
                              aria-label={t('common.actionsFor', { label: type.label })}
                            />
                          }
                        >
                          <MoreIcon />
                        </MenuTrigger>
                        <MenuContent align="end">
                          <MenuItem
                            onClick={() =>
                              navigate({
                                to: '/$workspace/relation-types/$code/edit',
                                params: { workspace, code: type.code }
                              })
                            }
                          >
                            {t('common.edit')}
                          </MenuItem>
                          <MenuItem
                            tone="danger"
                            icon={<TrashIcon />}
                            onClick={() => remove.mutate(type.code)}
                          >
                            {t('common.delete')}
                          </MenuItem>
                        </MenuContent>
                      </Menu>
                    </span>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
};
