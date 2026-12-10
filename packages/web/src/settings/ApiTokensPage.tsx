import type { ApiToken } from '@hyllahq/api-types/apiTokensContract';
import { Button } from '@hyllahq/components/Button';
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
import { errorMessage } from '../attributes/attributeQueries';
import { PageHeader } from '../routes/PageHeader';
import styles from '../users/UsersPage.module.css';
import { ApiTokenDialog } from './ApiTokenDialog';
import { apiTokensQuery } from './apiTokenQueries';
import { api } from '../lib/apiClient';

const day = (value: string | null) =>
  value === null ? null : new Date(value).toLocaleDateString();

const statusOf = (token: ApiToken) => {
  if (token.revoked_at !== null) return 'Revoked';
  if (token.expires_at !== null && new Date(token.expires_at) <= new Date()) return 'Expired';
  return 'Active';
};

export const ApiTokensPage = () => {
  const queryClient = useQueryClient();
  const tokens = useQuery(apiTokensQuery);
  const [creating, setCreating] = useState(false);

  const revoke = useMutation({
    mutationFn: (id: string) => api.apiTokens.revoke({ id }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: apiTokensQuery.queryKey })
  });

  const failure = tokens.error ?? revoke.error;

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Settings"
        title="API tokens"
        subtitle="Let a system sign in without a person. A token can do no more than you can, and cannot manage your account."
      >
        <Button onClick={() => setCreating(true)}>New token</Button>
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {tokens.data && tokens.data.length === 0 && (
        <p className={styles.muted}>You have no API tokens.</p>
      )}
      {tokens.data && tokens.data.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Token</TableHead>
              <TableHead>Created</TableHead>
              <TableHead>Expires</TableHead>
              <TableHead>Last used</TableHead>
              <TableHead>Status</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {tokens.data.map(token => {
              const status = statusOf(token);
              return (
                <TableRow key={token.id}>
                  <TableCell>{token.name}</TableCell>
                  <TableCell>
                    <code>{token.prefix}…</code>
                  </TableCell>
                  <TableCell>{day(token.created_at)}</TableCell>
                  <TableCell>
                    {day(token.expires_at) ?? <span className={styles.muted}>Never</span>}
                  </TableCell>
                  <TableCell>
                    {day(token.last_used_at) ?? <span className={styles.muted}>Never</span>}
                  </TableCell>
                  <TableCell>{status}</TableCell>
                  <TableCell>
                    <span className={styles.actions}>
                      {token.revoked_at === null && (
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
                      )}
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      {creating && <ApiTokenDialog onClose={() => setCreating(false)} />}
    </div>
  );
};
