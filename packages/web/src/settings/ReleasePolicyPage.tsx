import { Button } from '@hyllahq/components/Button';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useToast } from '@hyllahq/components/Toast';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import styles from '../ai/Ai.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { roleLabel } from '../i18n/labels';
import { api } from '../lib/apiClient';
import { Note } from '../lib/Note';
import { rolesQuery } from '../members/roleQueries';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const releasePolicyQuery = (workspace: string) =>
  queryOptions({
    queryKey: ['release-policy', workspace],
    queryFn: () => api.releases.policy.get({ workspace })
  });

type ReleasePolicy = Awaited<ReturnType<typeof api.releases.policy.get>>;

const NOBODY = '';

const ReleasePolicyForm = ({
  policy,
  roles
}: {
  policy: ReleasePolicy;
  /** The roles that can sign a release off */
  roles: { value: string; label: string }[];
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const toasts = useToast();
  const [role, setRole] = useState(policy?.role_id ?? NOBODY);
  const [above, setAbove] = useState(policy?.above_products?.toString() ?? '');
  const save = useMutation({
    mutationFn: () =>
      api.releases.policy.set({
        workspace,
        policy:
          role === NOBODY
            ? null
            : { role_id: role, above_products: above === '' ? null : Number(above) }
      }),
    onSuccess: saved => {
      queryClient.setQueryData(releasePolicyQuery(workspace).queryKey, saved);
      toasts.add({ title: t('settings.releasePolicySaved') });
    }
  });
  const items = [{ value: NOBODY, label: t('settings.releasePolicyNone') }, ...roles];
  return (
    <form
      className={styles.form}
      onSubmit={event => {
        event.preventDefault();
        save.mutate();
      }}
    >
      {save.error && <p role="alert">{errorMessage(save.error)}</p>}
      <Field>
        <FieldLabel>{t('settings.releasePolicyRole')}</FieldLabel>
        <Select
          items={items}
          value={role}
          onValueChange={value => setRole(String(value ?? NOBODY))}
        >
          <SelectTrigger aria-label={t('settings.releasePolicyRole')} />
          <SelectContent>
            {items.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldDescription>{t('settings.releasePolicyRoleHint')}</FieldDescription>
      </Field>
      {roles.length === 0 && (
        <Note
          action={
            <Link to="/$workspace/settings/members" params={{ workspace }}>
              {t('common.membersRoles')}
            </Link>
          }
        >
          {t('settings.releasePolicyNoRoles')}
        </Note>
      )}
      {role !== NOBODY && (
        <Field>
          <FieldLabel>{t('settings.releasePolicyAbove')}</FieldLabel>
          <Input
            type="number"
            step={1}
            min={0}
            value={above}
            placeholder={t('settings.releasePolicyAlways')}
            onChange={event => setAbove(event.target.value)}
          />
        </Field>
      )}
      <div>
        <Button type="submit" disabled={save.isPending}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  );
};

/** Lets managers choose whether someone else has to approve a release before it is sent. */
export const ReleasePolicyPage = () => {
  const workspace = useWorkspaceId();
  const policy = useQuery(releasePolicyQuery(workspace));
  const roles = useQuery(rolesQuery(workspace));
  const failure = policy.error ?? roles.error;
  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.settings')}
        title={t('settings.releasePolicy')}
        subtitle={t('settings.releasePolicyHelp')}
      />
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {policy.data !== undefined && roles.data && (
        <ReleasePolicyForm
          key={workspace}
          policy={policy.data}
          roles={roles.data
            .filter(({ capabilities }) =>
              (['data.approve', 'data.view'] as const).every(one => capabilities.includes(one))
            )
            .map(role => ({ value: role.id, label: roleLabel(role) }))}
        />
      )}
    </div>
  );
};
