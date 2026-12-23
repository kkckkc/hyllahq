import type { Rule } from '@hyllahq/api-types/rulesContract';
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@hyllahq/components/AlertDialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Button } from '@hyllahq/components/Button';
import { TrashIcon } from '@hyllahq/components/icons';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ConditionSummary } from './ConditionSummary';
import { RuleDialog } from './RuleDialog';
import { rulesQuery } from './ruleQueries';
import styles from './RulesPage.module.css';

export const RulesPage = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const rules = useQuery(rulesQuery(workspace));
  const attributes = useQuery(attributesQuery(workspace));
  const types = useQuery(entityTypesQuery(workspace));
  const [dialog, setDialog] = useState<{ rule: Rule | null } | null>(null);
  const [deleting, setDeleting] = useState<Rule | null>(null);
  const canEdit = useCan('schema.edit');

  const remove = useMutation({
    mutationFn: (id: string) => api.rules.delete({ workspace, id }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['rules', workspace] })
  });
  const failure = rules.error ?? remove.error;
  const label = (items: { id: string; label: string }[] | undefined, id: string) =>
    items?.find(item => item.id === id)?.label ?? '';
  const scope = ({ target }: Rule) =>
    [...target.locales, ...target.channels].filter(code => code !== '*').join(', ');

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.model')}
        title={t('rules.title')}
        subtitle={t('rules.subtitle')}
      >
        {canEdit && <Button onClick={() => setDialog({ rule: null })}>{t('rules.addRule')}</Button>}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {rules.data?.length === 0 && <p className={styles.muted}>{t('rules.none')}</p>}
      {(rules.data?.length ?? 0) > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('common.name')}</TableHead>
              <TableHead>{t('common.code')}</TableHead>
              <TableHead>{t('rules.entityType')}</TableHead>
              <TableHead>{t('rules.target')}</TableHead>
              <TableHead>{t('rules.status')}</TableHead>
              {canEdit && <TableHead />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rules.data?.map(rule => (
              <TableRow
                key={rule.id}
                className={canEdit ? styles.clickable : undefined}
                onClick={canEdit ? () => setDialog({ rule }) : undefined}
              >
                <TableCell>
                  {rule.name}
                  {rule.conditions.length > 0 && (
                    <ConditionSummary rule={rule} attributes={attributes.data ?? []} />
                  )}
                  {rule.problem && <span className={styles.problem}>{rule.problem}</span>}
                </TableCell>
                <TableCell>
                  <code className={styles.code}>{rule.code}</code>
                </TableCell>
                <TableCell>{label(types.data, rule.entity_type_id)}</TableCell>
                <TableCell>
                  {label(attributes.data, rule.target.attribute_id)}
                  {scope(rule) && <span className={styles.muted}> · {scope(rule)}</span>}
                </TableCell>
                <TableCell>{rule.enabled ? t('rules.on') : t('rules.off')}</TableCell>
                {canEdit && (
                  <TableCell onClick={event => event.stopPropagation()}>
                    <span className={styles.actions}>
                      <Button
                        variant="ghost"
                        tone="neutral"
                        size="sm"
                        aria-label={t('rules.delete', { name: rule.name })}
                        onClick={() => {
                          remove.reset();
                          setDeleting(rule);
                        }}
                      >
                        <TrashIcon />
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
        <RuleDialog
          key={dialog.rule?.id ?? 'new'}
          rule={dialog.rule}
          onClose={() => setDialog(null)}
        />
      )}
      <AlertDialog open={deleting !== null} onOpenChange={open => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>{t('common.delete2', { deleting: deleting?.name })}</AlertDialogTitle>
          <AlertDialogDescription>{t('rules.deleteWarning')}</AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<DialogCancel />}>{t('common.cancel')}</AlertDialogClose>
            <AlertDialogClose
              render={<DialogConfirm destructive />}
              onClick={() => deleting && remove.mutate(deleting.id)}
            >
              {t('common.delete')}
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
