import type { CreatedApiToken } from '@hyllahq/api-types/apiTokensContract';
import { CAPABILITIES, CAPABILITY_INFO, type Capability } from '@hyllahq/api-types/permissions';
import type { ServiceAccount } from '@hyllahq/api-types/serviceAccountsContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { api } from '../lib/apiClient';
import { rolesQuery } from '../members/roleQueries';
import { apiTokensQuery } from './apiTokenQueries';
import { serviceAccountsQuery, serviceAccountTokensQuery } from './serviceAccountQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/**
 * Makes a token, for the user or for a service account of the workspace. The secret is shown
 * once, here, and cannot be retrieved afterwards.
 */
export const ApiTokenDialog = ({
  account,
  onClose
}: {
  account?: ServiceAccount;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [capabilities, setCapabilities] = useState<Capability[]>(['workspace.view']);
  const [expires, setExpires] = useState('');
  const [created, setCreated] = useState<CreatedApiToken | null>(null);
  const [error, setError] = useState<unknown>(null);

  // A token can hold only what its owner holds: the user, or the roles of the account
  const userHolds = {
    'workspace.view': useCan('workspace.view'),
    'data.view': useCan('data.view'),
    'data.edit': useCan('data.edit'),
    'data.approve': useCan('data.approve'),
    'schema.edit': useCan('schema.edit'),
    'members.manage': useCan('members.manage'),
    'audit.view': useCan('audit.view')
  } satisfies Record<Capability, boolean>;
  const roles = useQuery({
    ...rolesQuery(workspace),
    enabled: account !== undefined
  });
  const accountHolds = new Set(
    (roles.data ?? [])
      .filter(
        role =>
          account?.roles.includes(role.id) ||
          account?.scoped_roles.some(grant => grant.role === role.id)
      )
      .flatMap(role => role.capabilities)
  );
  const mayHold = (capability: Capability) =>
    account === undefined ? userHolds[capability] : accountHolds.has(capability);

  const create = useMutation({
    mutationFn: () => {
      const request = {
        name,
        workspace,
        capabilities,
        // The date picker gives a day; the token works through the end of it
        expires_at: expires === '' ? null : new Date(`${expires}T23:59:59`).toISOString()
      };
      return account === undefined
        ? api.apiTokens.create(request)
        : api.serviceAccounts.createToken({ ...request, id: account.id });
    },
    onSuccess: token => {
      setCreated(token);
      if (account === undefined) {
        void queryClient.invalidateQueries({
          queryKey: apiTokensQuery.queryKey
        });
      } else {
        void queryClient.invalidateQueries({
          queryKey: serviceAccountsQuery(workspace).queryKey
        });
        void queryClient.invalidateQueries({
          queryKey: serviceAccountTokensQuery(workspace, account.id).queryKey
        });
      }
    },
    onError: setError
  });

  const toggle = (capability: Capability, on: boolean) =>
    setCapabilities(current => {
      const next = on ? [...current, capability] : current.filter(c => c !== capability);
      // Editing records needs seeing them
      return capability === 'data.view' && !on
        ? next.filter(c => c !== 'data.edit' && c !== 'data.approve')
        : next;
    });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    create.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {created
              ? 'Token created'
              : account === undefined
                ? 'New API token'
                : `New token for ${account.display_name}`}
          </DialogTitle>
          <DialogDescription>
            {created
              ? 'Copy the token now. It is not shown again.'
              : account === undefined
                ? 'For a system that signs in without a person. It can do no more than you can.'
                : 'The system signs in as the service account. It can do no more than the account’s roles allow.'}
          </DialogDescription>
        </DialogHeader>
        {created ? (
          <>
            <DialogBody>
              <Field>
                <FieldLabel>{created.name}</FieldLabel>
                <Input readOnly value={created.token} onFocus={event => event.target.select()} />
              </Field>
            </DialogBody>
            <DialogActions>
              <Button
                type="button"
                variant="ghost"
                tone="neutral"
                onClick={() => void navigator.clipboard.writeText(created.token)}
              >
                Copy
              </Button>
              <Button type="button" onClick={onClose}>
                Done
              </Button>
            </DialogActions>
          </>
        ) : (
          <DialogForm onSubmit={submit}>
            <DialogBody>
              <Field>
                <FieldLabel>Name</FieldLabel>
                <Input
                  required
                  maxLength={100}
                  value={name}
                  onChange={event => setName(event.target.value)}
                />
              </Field>
              {CAPABILITIES.map(capability => (
                <Checkbox
                  key={capability}
                  checked={capabilities.includes(capability)}
                  disabled={
                    !mayHold(capability) ||
                    capability === 'workspace.view' ||
                    ((capability === 'data.edit' || capability === 'data.approve') &&
                      !capabilities.includes('data.view'))
                  }
                  onCheckedChange={on => toggle(capability, on)}
                >
                  {CAPABILITY_INFO[capability].label}: {CAPABILITY_INFO[capability].description}
                </Checkbox>
              ))}
              <Field>
                <FieldLabel>Expires (optional)</FieldLabel>
                <Input
                  type="date"
                  value={expires}
                  min={new Date().toISOString().slice(0, 10)}
                  onChange={event => setExpires(event.target.value)}
                />
              </Field>
              {error !== null && (
                <p className={dialogStyles.error} role="alert">
                  {errorMessage(error)}
                </p>
              )}
            </DialogBody>
            <DialogActions>
              <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={create.isPending || name.trim() === ''}>
                Create token
              </Button>
            </DialogActions>
          </DialogForm>
        )}
      </DialogContent>
    </Dialog>
  );
};
