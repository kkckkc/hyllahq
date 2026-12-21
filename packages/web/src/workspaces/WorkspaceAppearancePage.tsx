import { Button } from '@hyllahq/components/Button';
import { Form } from '@hyllahq/components/Form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCurrentWorkspace, workspacesQuery } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import styles from '../settings/ApiTokensPage.module.css';
import { useWorkspaceId } from './currentWorkspace';
import { WorkspaceAppearanceFields } from './WorkspaceAppearanceFields';

/** Lets managers mark the workspace as production, staging or demo and choose its avatar colour. */
export const WorkspaceAppearancePage = () => {
  const workspace = useWorkspaceId();
  const current = useCurrentWorkspace();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<{
    environment: NonNullable<typeof current>['environment'];
    avatar_colour: NonNullable<typeof current>['avatar_colour'];
  } | null>(null);
  const [saved, setSaved] = useState(false);

  const values = draft ?? current;

  const save = useMutation({
    mutationFn: (next: NonNullable<typeof draft>) => api.workspaces.update({ workspace, ...next }),
    onSuccess: updated => {
      setDraft(null);
      setSaved(true);
      queryClient.setQueryData(workspacesQuery.queryKey, workspaces =>
        workspaces?.map(entry => (entry.id === updated.id ? updated : entry))
      );
    }
  });

  const change = (changes: Partial<NonNullable<typeof draft>>) => {
    if (!values) return;
    setSaved(false);
    setDraft({
      environment: values.environment,
      avatar_colour: values.avatar_colour,
      ...changes
    });
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (draft) save.mutate(draft);
  };

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.settings')}
        title={t('workspaces.appearance')}
        subtitle={t('workspaces.appearanceHelp')}
      />
      {values && (
        <Form onSubmit={submit}>
          <WorkspaceAppearanceFields
            environment={values.environment}
            colour={values.avatar_colour}
            onEnvironmentChange={environment => change({ environment })}
            onColourChange={avatar_colour => change({ avatar_colour })}
          />
          {save.isError && <p role="alert">{errorMessage(save.error)}</p>}
          {saved && <p role="status">{t('workspaces.appearanceSaved')}</p>}
          <div>
            <Button type="submit" disabled={draft === null || save.isPending}>
              {save.isPending ? t('common.saving') : t('common.save')}
            </Button>
          </div>
        </Form>
      )}
    </div>
  );
};
