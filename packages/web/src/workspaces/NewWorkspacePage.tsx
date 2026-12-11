import { workspaceIdSchema } from '@hyllahq/api-types/workspacesContract';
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
import styles from './WorkspacesPage.module.css';

/** Creates an empty workspace, for platform administrators, and opens it. */
export const NewWorkspacePage = () => {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  // Suggested from the name until the user types an id of their own
  const [typedId, setTypedId] = useState<string | null>(null);
  const id = typedId ?? workspaceIdFromName(name);
  const idProblem = id === '' ? null : workspaceIdSchema.safeParse(id).error?.issues[0]?.message;

  const create = useMutation({
    mutationFn: () => api.workspaces.create({ id, name }),
    onSuccess: async workspace => {
      queryClient.setQueryData(
        workspacesQuery.queryKey,
        workspaces =>
          workspaces && [...workspaces, workspace].sort((a, b) => a.name.localeCompare(b.name))
      );
      await navigate({
        to: '/$workspace',
        params: { workspace: workspace.id }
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
          <h1 className={styles.title}>Create a workspace</h1>
          <p className={styles.subtitle}>
            A workspace has its own products, data model, channels and members. It starts empty.
          </p>
        </header>
        <Form className={styles.form} onSubmit={submit}>
          <Field>
            <FieldLabel>Name</FieldLabel>
            <Input
              required
              autoFocus
              maxLength={100}
              value={name}
              onChange={event => setName(event.target.value)}
            />
          </Field>
          <Field invalid={idProblem !== null && idProblem !== undefined}>
            <FieldLabel>Identifier</FieldLabel>
            <Input
              required
              maxLength={40}
              value={id}
              onChange={event => setTypedId(event.target.value)}
            />
            <FieldDescription>
              {idProblem ?? (
                <>
                  Used in links, such as{' '}
                  <span className={styles.url}>
                    {window.location.host}/{id || '…'}/
                  </span>
                  . It cannot be changed later.
                </>
              )}
            </FieldDescription>
          </Field>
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
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={create.isPending || name.trim() === '' || id === '' || !!idProblem}
            >
              Create workspace
            </Button>
          </FormActions>
        </Form>
      </div>
    </main>
  );
};
