import type { Rule } from '@hyllahq/api-types/rulesContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';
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
import { useState } from 'react';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { CriteriaSummary } from '../criteria/CriteriaSummary';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { channelsQuery, entityTypesQuery } from '../entities/entityTypeQueries';
import { format, t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { localesQuery } from '../locales/localeQueries';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { RuleLastRun } from './RuleLastRun';
import { deleteWarning, isCheck, kindLabel, runsLabel, severityLabel } from './ruleLabels';
import { isUnderWay, ruleActivityQuery, rulesQuery } from './ruleQueries';
import { labelOf } from './ruleScopes';
import { RuleStatusBadge } from './RuleStatusBadge';
import { useRuleStatus } from './useRuleStatus';
import styles from './RulesPage.module.css';

export const RulesPage = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const rules = useQuery(rulesQuery(workspace));
  const activity = useQuery(ruleActivityQuery(workspace));
  const attributes = useQuery(attributesQuery(workspace));
  const types = useQuery(entityTypesQuery(workspace));
  const locales = useQuery(localesQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const catalogs = useQuery(catalogsQuery(workspace));
  const navigate = useNavigate();
  const [deleting, setDeleting] = useState<Rule | null>(null);
  const [emptying, setEmptying] = useState<Rule | null>(null);
  const { setStatus, removeValues, run } = useRuleStatus();
  const canEdit = useCan('schema.edit');
  const isAdmin = useCan('members.manage');

  const remove = useMutation({
    mutationFn: (id: string) => api.rules.delete({ workspace, id }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['rules', workspace] })
  });
  const edit = ({ code }: Rule) =>
    navigate({ to: '/$workspace/rules/$code/edit', params: { workspace, code } });
  const failure = rules.error ?? activity.error ?? remove.error ?? setStatus.error ?? run.error;
  const label = (items: { id: string; label: string }[] | undefined, id: string) =>
    items?.find(item => item.id === id)?.label ?? '';
  /** The languages and then the channels or catalogs a rule is for; a dash when what it writes has neither */
  const scope = (rule: Rule) =>
    [
      rule.locales.map(code => (code === unscoped ? '' : labelOf(locales.data, code))),
      rule.channels.map(code => (code === unscoped ? '' : labelOf(channels.data, code))),
      rule.catalogs.map(code => labelOf(catalogs.data, code))
    ]
      .map(names => names.join(', '))
      .filter(names => names !== '')
      .join(' · ') || '—';

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.model')}
        title={t('rules.title')}
        subtitle={t('rules.subtitle')}
      >
        {canEdit && (
          <Button onClick={() => navigate({ to: '/$workspace/rules/new', params: { workspace } })}>
            {t('rules.newRule')}
          </Button>
        )}
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {rules.data?.length === 0 && <p className={styles.muted}>{t('rules.none')}</p>}
      {(rules.data?.length ?? 0) > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('common.name')}</TableHead>
              <TableHead>{t('rules.entityType')}</TableHead>
              <TableHead>{t('rules.rowFor')}</TableHead>
              <TableHead>{t('rules.kind')}</TableHead>
              <TableHead>{t('rules.target')}</TableHead>
              <TableHead>{t('rules.status')}</TableHead>
              <TableHead>{t('rules.values')}</TableHead>
              <TableHead title={t('rules.lastRunHint')}>{t('rules.lastRun')}</TableHead>
              {canEdit && <TableHead />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rules.data?.map(rule => {
              const held = activity.data?.find(({ rule_id }) => rule_id === rule.id);
              const checks = isCheck(rule);
              const severity = (rule.draft ? rule.draft.check : rule.check)?.severity;
              const locked = rule.mode === 'overwrite' && !isAdmin;
              return (
                <TableRow
                  key={rule.id}
                  className={canEdit ? styles.clickable : undefined}
                  onClick={canEdit ? () => edit(rule) : undefined}
                >
                  <TableCell>
                    <span className={styles.name}>
                      {canEdit ? (
                        <Link
                          to="/$workspace/rules/$code/edit"
                          params={{ workspace, code: rule.code }}
                          className={styles.link}
                          onClick={event => event.stopPropagation()}
                        >
                          {rule.name}
                        </Link>
                      ) : (
                        rule.name
                      )}
                      <code className={styles.code}>{rule.code}</code>
                    </span>
                    {rule.record_filter.conditions.length > 0 && (
                      <span className={styles.conditions}>
                        <CriteriaSummary
                          criteria={{
                            entity_type_id: rule.entity_type_id,
                            record_filter: rule.record_filter
                          }}
                          withType={false}
                        />
                      </span>
                    )}
                    {rule.check && (
                      <span className={styles.conditions}>
                        {t('rules.mustHoldSummary')}{' '}
                        <CriteriaSummary
                          criteria={{
                            entity_type_id: rule.entity_type_id,
                            record_filter: rule.check.requirement
                          }}
                          withType={false}
                        />
                      </span>
                    )}
                    {rule.problem && <span className={styles.problem}>{rule.problem}</span>}
                    {/* The one that is the reason nothing can be applied has been said */}
                    {rule.actions.map(
                      ({ problem, attribute_id }, index) =>
                        problem !== null &&
                        problem !== rule.problem && (
                          <span key={attribute_id} className={styles.problem}>
                            {t('rules.actionProblem', {
                              action: t('rules.actionNamed', {
                                number: index + 1,
                                name: label(attributes.data, attribute_id) || '—'
                              }),
                              problem
                            })}
                          </span>
                        )
                    )}
                  </TableCell>
                  <TableCell>{label(types.data, rule.entity_type_id)}</TableCell>
                  <TableCell className={styles.muted}>{scope(rule)}</TableCell>
                  <TableCell>
                    {severity
                      ? t('rules.kindCheck', { severity: severityLabel(severity) })
                      : [...new Set(rule.actions.map(({ kind }) => kindLabel(kind)))].join(', ')}
                  </TableCell>
                  <TableCell>
                    {checks
                      ? '—'
                      : rule.actions
                          .map(({ attribute_id }) => label(attributes.data, attribute_id))
                          .filter(name => name !== '')
                          .join(', ')}
                  </TableCell>
                  <TableCell>
                    <RuleStatusBadge status={rule.status} />
                    {rule.output === 'propose' && (
                      <span className={styles.muted}> · {t('rules.proposes')}</span>
                    )}
                    {rule.runs !== 'on_change' && (
                      <span className={styles.muted}> · {runsLabel(rule.runs)}</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {checks ? '—' : held && rule.status !== 'draft' && format().number(held.values)}
                  </TableCell>
                  <TableCell onClick={event => event.stopPropagation()}>
                    {held?.last_run ? <RuleLastRun rule={rule} run={held.last_run} /> : '—'}
                  </TableCell>
                  {canEdit && (
                    <TableCell onClick={event => event.stopPropagation()}>
                      <span className={styles.actions}>
                        <Menu>
                          <MenuTrigger
                            render={
                              <Button
                                variant="ghost"
                                tone="neutral"
                                size="sm"
                                aria-label={t('common.actionsFor', { label: rule.name })}
                              />
                            }
                          >
                            <MoreIcon />
                          </MenuTrigger>
                          <MenuContent align="end">
                            <MenuItem onClick={() => edit(rule)}>{t('common.edit')}</MenuItem>
                            {rule.status === 'active' && !checks && (
                              <MenuItem
                                disabled={locked || !held || isUnderWay(held) || run.isPending}
                                onClick={() => run.mutate(rule.id)}
                              >
                                {t('rules.runNow')}
                              </MenuItem>
                            )}
                            {rule.status !== 'draft' && (
                              <MenuItem
                                disabled={locked || setStatus.isPending}
                                onClick={() =>
                                  setStatus.mutate({
                                    id: rule.id,
                                    status: rule.status === 'active' ? 'paused' : 'active'
                                  })
                                }
                              >
                                {rule.status === 'active' ? t('rules.pause') : t('rules.resume')}
                              </MenuItem>
                            )}
                            {rule.status === 'paused' && (held?.values ?? 0) > 0 && (
                              <MenuItem
                                tone="danger"
                                disabled={locked}
                                onClick={() => {
                                  removeValues.reset();
                                  setEmptying(rule);
                                }}
                              >
                                {t('rules.removeValues')}
                              </MenuItem>
                            )}
                            <MenuItem
                              tone="danger"
                              icon={<TrashIcon />}
                              disabled={locked}
                              onClick={() => {
                                remove.reset();
                                setDeleting(rule);
                              }}
                            >
                              {t('common.delete')}
                            </MenuItem>
                          </MenuContent>
                        </Menu>
                      </span>
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      <AlertDialog open={deleting !== null} onOpenChange={open => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>{t('common.delete2', { deleting: deleting?.name })}</AlertDialogTitle>
          <AlertDialogDescription>{deleting && deleteWarning(deleting)}</AlertDialogDescription>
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
      <ConfirmDialog
        open={emptying !== null}
        title={t('rules.removeValuesOf', { name: emptying?.name })}
        description={t('rules.removeValuesWarning')}
        error={removeValues.error ? errorMessage(removeValues.error) : undefined}
        pending={removeValues.isPending}
        confirmLabel={t('rules.removeValues')}
        onConfirm={() =>
          emptying && removeValues.mutate(emptying.id, { onSuccess: () => setEmptying(null) })
        }
        onClose={() => setEmptying(null)}
      />
    </div>
  );
};
