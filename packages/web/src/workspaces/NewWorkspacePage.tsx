import { rich } from '../i18n/rich';
import { t } from '../i18n/i18n';
import {
  type WorkspaceColour,
  type WorkspaceEnvironment,
  workspaceIdSchema
} from '@hyllahq/api-types/workspacesContract';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Form, FormActions } from '@hyllahq/components/Form';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { workspacesQuery } from '../auth/workspaceAccess';
import { api } from '../lib/apiClient';
import { Brand } from '../routes/Brand';
import { workspaceIdFromName } from './pickWorkspace';
import { WorkspaceAppearanceFields } from './WorkspaceAppearanceFields';
import styles from './WorkspacesPage.module.css';

/** Creates an empty workspace, for platform administrators, and opens it. */
export const NewWorkspacePage = () => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  // Suggested from the name until the user types an id of their own
  const [typedId, setTypedId] = useState<string | null>(null);
  const [environment, setEnvironment] = useState<WorkspaceEnvironment | null>(null);
  const [colour, setColour] = useState<WorkspaceColour | null>(null);
  const id = typedId ?? workspaceIdFromName(name);
  const idProblem = id === '' ? null : workspaceIdSchema.safeParse(id).error?.issues[0]?.message;

  const create = useMutation({
    mutationFn: () => api.workspaces.create({ id, name, environment, avatar_colour: colour }),
    onSuccess: async workspace => {
      queryClient.setQueryData(
        workspacesQuery.queryKey,
        workspaces =>
          workspaces && [...workspaces, workspace].sort((a, b) => a.name.localeCompare(b.name))
      );
      await navigate({
        to: '/$workspace/settings/setup',
        params: { workspace: workspace.id },
        search: {}
      });
    }
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    create.mutate();
  };

  return (
    <main className={styles.screen}>
      <div className={styles.card}>
        <header className={styles.header}>
          <div className={styles.brand}>
            <Brand />
          </div>
          <p className={styles.subtitle}>{t('workspaces.identityStep')}</p>
          <h1 className={styles.title}>{t('workspaces.createAWorkspace')}</h1>
          <p className={styles.subtitle}>{t('workspaces.aWorkspaceHasItsOwn')}</p>
        </header>
        <Form className={styles.form} onSubmit={submit}>
          <Field>
            <FieldLabel>{t('common.name')}</FieldLabel>
            <Input
              required
              autoFocus
              maxLength={100}
              value={name}
              onChange={event => setName(event.target.value)}
            />
          </Field>
          <Field invalid={idProblem !== null && idProblem !== undefined}>
            <FieldLabel>{t('common.identifier')}</FieldLabel>
            <Input
              required
              maxLength={40}
              value={id}
              onChange={event => setTypedId(event.target.value)}
            />
            <FieldDescription>
              {idProblem ??
                rich(t('workspaces.usedInLinks'), {
                  url: (
                    <span className={styles.url}>
                      {window.location.host}/{id || '…'}/
                    </span>
                  )
                })}
            </FieldDescription>
          </Field>
          <WorkspaceAppearanceFields
            environment={environment}
            colour={colour}
            onEnvironmentChange={setEnvironment}
            onColourChange={setColour}
          />
          {create.error && (
            <p className={styles.error} role="alert">
              {errorMessage(create.error)}
            </p>
          )}
          <FormActions>
            <Button
              type="button"
              variant="ghost"
              tone="neutral"
              // Back to the workspace the user came from
              onClick={() => navigate({ to: '/' })}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              disabled={create.isPending || name.trim() === '' || id === '' || !!idProblem}
            >
              {t('common.createWorkspace')}
            </Button>
          </FormActions>
        </Form>
      </div>
    </main>
  );
};
