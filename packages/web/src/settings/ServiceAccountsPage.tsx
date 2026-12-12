import type { ApiToken } from '@hyllahq/api-types/apiTokensContract';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { attributeGroupsQuery, errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { limitText } from '../members/limitText';
import { membersQuery } from '../members/memberQueries';
import { rolesQuery } from '../members/roleQueries';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ApiTokenDialog } from './ApiTokenDialog';
import styles from './ApiTokensPage.module.css';
import { serviceAccountsQuery, serviceAccountTokensQuery } from './serviceAccountQueries';

const day = (value: string) => new Date(value).toLocaleDateString();

const isLive = (token: ApiToken) =>
  token.revoked_at === null &&
  (token.expires_at === null || new Date(token.expires_at) > new Date());

/** Names the account and gives it roles for the whole workspace; limits are set under Members. */
const CreateAccountDialog = ({ onClose }: { onClose: () => void }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const roles = useQuery(rolesQuery(workspace));
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [error, setError] = useState<unknown>(null);

  const create = useMutation({
    mutationFn: () =>
      api.serviceAccounts.create({
        workspace,
        display_name: name,
        roles: chosen
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: serviceAccountsQuery(workspace).queryKey
      });
      void queryClient.invalidateQueries({
        queryKey: membersQuery(workspace).queryKey
      });
      onClose();
    },
    onError: setError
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
          <DialogTitle>New service account</DialogTitle>
          <DialogDescription>
            For a system such as an ERP or a webshop. It is a member of this workspace with the
            roles you give it, cannot sign in, and uses the tokens you issue for it.
          </DialogDescription>
        </DialogHeader>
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
            {roles.data?.map(role => (
              <Checkbox
                key={role.id}
                checked={chosen.includes(role.id)}
                onCheckedChange={on =>
                  setChosen(current =>
                    on ? [...current, role.id] : current.filter(id => id !== role.id)
                  )
                }
              >
                {role.label}
              </Checkbox>
            ))}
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
            <Button
              type="submit"
              disabled={create.isPending || name.trim() === '' || chosen.length === 0}
            >
              Create account
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};

/** The tokens of an account, to issue and revoke them. */
const TokensDialog = ({ account, onClose }: { account: ServiceAccount; onClose: () => void }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const tokens = useQuery(serviceAccountTokensQuery(workspace, account.id));
  const [issuing, setIssuing] = useState(false);
  const groupCodes = new Map(
    (useQuery(attributeGroupsQuery(workspace)).data ?? []).map(group => [group.id, group.code])
  );

  const revoke = useMutation({
    mutationFn: (tokenId: string) =>
      api.serviceAccounts.revokeToken({
        workspace,
        id: account.id,
        token_id: tokenId
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: serviceAccountsQuery(workspace).queryKey
      });
      void queryClient.invalidateQueries({
        queryKey: serviceAccountTokensQuery(workspace, account.id).queryKey
      });
    }
  });

  if (issuing) return <ApiTokenDialog account={account} onClose={() => setIssuing(false)} />;

  const failure = tokens.error ?? revoke.error;
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Tokens of {account.display_name}</DialogTitle>
          <DialogDescription>
            A system signs in with one of these as <code>{account.username}</code>.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {failure && <p role="alert">{errorMessage(failure)}</p>}
          {tokens.data?.length === 0 && <p className={styles.muted}>No tokens yet.</p>}
          {tokens.data?.map(token => (
            <div key={token.id} className={styles.actions}>
              <span className={styles.name}>
                <span className={styles.nameText}>{token.name}</span>
                <code className={styles.prefix}>
                  {token.prefix}… · {token.capabilities.join(', ')}
                  {token.expires_at !== null && ` · expires ${day(token.expires_at)}`}
                </code>
                {limitText(token) !== '' && (
                  <span className={styles.limit}>
                    Limited to {limitText(token, id => groupCodes.get(id) ?? id)}
                  </span>
                )}
              </span>
              {isLive(token) ? (
                <Button
                  variant="ghost"
                  tone="danger"
                  size="sm"
                  onClick={() => {
                    revoke.reset();
                    revoke.mutate(token.id);
                  }}
                >
                  Revoke
                </Button>
              ) : (
                <span className={styles.muted}>
                  {token.revoked_at === null ? 'Expired' : 'Revoked'}
                </span>
              )}
            </div>
          ))}
        </DialogBody>
        <DialogActions>
          <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
            Close
          </Button>
          <Button type="button" disabled={!account.is_active} onClick={() => setIssuing(true)}>
            Issue token
          </Button>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
};

export const ServiceAccountsPage = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const accounts = useQuery(serviceAccountsQuery(workspace));
  const roles = useQuery(rolesQuery(workspace));
  const [creating, setCreating] = useState(false);
  const [tokensOf, setTokensOf] = useState<ServiceAccount | null>(null);

  const setActive = useMutation({
    mutationFn: ({ id, is_active }: { id: string; is_active: boolean }) =>
      api.serviceAccounts.update({ workspace, id, is_active }),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: serviceAccountsQuery(workspace).queryKey
      })
  });

  const roleName = (id: string) => roles.data?.find(role => role.id === id)?.label ?? id;
  const failure = accounts.error ?? setActive.error;

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Settings"
        title="Service accounts"
        subtitle="Members that are systems, not people. They sign in only with the tokens you issue for them, so an integration does not depend on who set it up."
      >
        <Button onClick={() => setCreating(true)}>Create account</Button>
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {accounts.data?.length === 0 && (
        <p className={styles.muted}>This workspace has no service accounts.</p>
      )}
      {accounts.data && accounts.data.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Account</TableHead>
              <TableHead>Roles</TableHead>
              <TableHead>Tokens</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {accounts.data.map(account => (
              <TableRow key={account.id}>
                <TableCell>
                  <span className={styles.name}>
                    <span className={styles.nameText}>{account.display_name}</span>
                    <code className={styles.prefix}>
                      {account.username}
                      {!account.is_active && ' · Deactivated'}
                    </code>
                  </span>
                </TableCell>
                <TableCell>
                  <span className={styles.scopes}>
                    {[
                      ...new Set([
                        ...account.roles,
                        ...account.scoped_roles.map(grant => grant.role)
                      ])
                    ].map(role => (
                      <code key={role} className={styles.chip}>
                        {roleName(role)}
                      </code>
                    ))}
                  </span>
                </TableCell>
                <TableCell>
                  {account.active_tokens} active
                  {account.last_used_at !== null && (
                    <span className={styles.muted}> · last used {day(account.last_used_at)}</span>
                  )}
                </TableCell>
                <TableCell>
                  <span className={styles.actions}>
                    <Button variant="ghost" size="sm" onClick={() => setTokensOf(account)}>
                      Tokens
                    </Button>
                    <Button
                      variant="ghost"
                      tone={account.is_active ? 'danger' : 'neutral'}
                      size="sm"
                      onClick={() => {
                        setActive.reset();
                        setActive.mutate({
                          id: account.id,
                          is_active: !account.is_active
                        });
                      }}
                    >
                      {account.is_active ? 'Deactivate' : 'Reactivate'}
                    </Button>
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {creating && <CreateAccountDialog onClose={() => setCreating(false)} />}
      {tokensOf && (
        <TokensDialog
          // The list holds the latest state of the account, such as whether it is active
          account={accounts.data?.find(account => account.id === tokensOf.id) ?? tokensOf}
          onClose={() => setTokensOf(null)}
        />
      )}
    </div>
  );
};
