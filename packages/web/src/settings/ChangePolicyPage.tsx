import type { ChangePolicy } from '@hyllahq/api-types/changePolicyContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { attributeGroupsQuery, errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { roleLabel } from '../i18n/labels';
import { api } from '../lib/apiClient';
import { membersQuery } from '../members/memberQueries';
import { rolesQuery } from '../members/roleQueries';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { changePolicyQuery } from './changePolicyQueries';
import styles from './ApiTokensPage.module.css';

type Key = keyof ChangePolicy;

const toggled = (ids: string[], id: string, on: boolean) =>
  on ? [...ids, id] : ids.filter(held => held !== id);

/** Lets managers choose who must propose changes instead of saving them. */
export const ChangePolicyPage = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const policy = useQuery(changePolicyQuery(workspace));
  const roles = useQuery(rolesQuery(workspace));
  const members = useQuery(membersQuery(workspace));
  const groups = useQuery(attributeGroupsQuery(workspace));
  const [draft, setDraft] = useState<ChangePolicy | null>(null);
  const [saved, setSaved] = useState(false);

  const current = draft ?? policy.data;

  const save = useMutation({
    mutationFn: (next: ChangePolicy) => api.changePolicy.set({ workspace, ...next }),
    onSuccess: async next => {
      setDraft(null);
      setSaved(true);
      queryClient.setQueryData(changePolicyQuery(workspace).queryKey, next);
      // What the policy requires of the signed in user is part of the workspace they see
      await queryClient.invalidateQueries({ queryKey: ['workspaces'] });
    }
  });

  const change = (key: Key, id: string, on: boolean) => {
    if (!current) return;
    setSaved(false);
    setDraft({ ...current, [key]: toggled(current[key], id, on) });
  };

  const section = (
    key: Key,
    title: string,
    options: { id: string; label: string }[] | undefined
  ) => (
    <section aria-label={title}>
      <h2>{title}</h2>
      {options?.map(option => (
        <Checkbox
          key={option.id}
          checked={current?.[key].includes(option.id) ?? false}
          onCheckedChange={on => change(key, option.id, on)}
        >
          {option.label}
        </Checkbox>
      ))}
    </section>
  );

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.settings')}
        title={t('settings.requireProposals')}
        subtitle={t('settings.requireProposalsHelp')}
      >
        <Button
          disabled={draft === null || save.isPending}
          onClick={() => draft && save.mutate(draft)}
        >
          {save.isPending ? t('common.saving') : t('common.save')}
        </Button>
      </PageHeader>
      {save.isError && <p role="alert">{errorMessage(save.error)}</p>}
      {saved && <p role="status">{t('settings.requireProposalsSaved')}</p>}
      {section(
        'role_ids',
        t('settings.proposalRoles'),
        roles.data?.map(role => ({ id: role.id, label: roleLabel(role) }))
      )}
      {section(
        'user_ids',
        t('settings.proposalPeople'),
        members.data
          ?.filter(member => member.kind === 'person')
          .map(member => ({ id: member.user_id, label: member.display_name }))
      )}
      {section(
        'attribute_group_ids',
        t('settings.proposalAttributeGroups'),
        groups.data?.map(group => ({ id: group.id, label: group.label }))
      )}
    </div>
  );
};
