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
import { attributeGroupsQuery, errorMessage } from '../attributes/attributeQueries';
import { limitText } from '../members/limitText';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ApiTokensPage.module.css';
import { ApiTokenDialog } from './ApiTokenDialog';
import { apiTokensQuery } from './apiTokenQueries';
import { api } from '../lib/apiClient';

const day = (value: string | null) =>
  value === null ? null : new Date(value).toLocaleDateString();

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const ago = (value: string) => {
  const seconds = Math.round((new Date(value).getTime() - Date.now()) / 1000);
  const units = [
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60]
  ] as const;
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit);
  }
  return 'just now';
};

const statusOf = (token: ApiToken) => {
  if (token.revoked_at !== null) return 'Revoked';
  if (token.expires_at !== null && new Date(token.expires_at) <= new Date()) return 'Expired';
  return 'Active';
};

export const ApiTokensPage = () => {
  const queryClient = useQueryClient();
  const tokens = useQuery(apiTokensQuery);
  const [creating, setCreating] = useState(false);
  const workspace = useWorkspaceId();
  // Names the groups of this workspace; those of tokens for other workspaces show as ids
  const groupCodes = new Map(
    (useQuery(attributeGroupsQuery(workspace)).data ?? []).map(group => [group.id, group.code])
  );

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
        <Button onClick={() => setCreating(true)}>Create token</Button>
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {tokens.data && tokens.data.length === 0 && (
        <p className={styles.muted}>You have no API tokens.</p>
      )}
      {tokens.data && tokens.data.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Token</TableHead>
              <TableHead>Permissions</TableHead>
              <TableHead>Last used</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {tokens.data.map(token => {
              const status = statusOf(token);
              const limits = limitText(token, id => groupCodes.get(id) ?? id);
              return (
                <TableRow key={token.id}>
                  <TableCell>
                    <span className={styles.name}>
                      <span className={styles.nameText}>{token.name}</span>
                      <code className={styles.prefix}>
                        {token.prefix}…
                        {token.expires_at !== null && ` · expires ${day(token.expires_at)}`}
                      </code>
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className={styles.scopes}>
                      {token.capabilities.map(capability => (
                        <code key={capability} className={styles.chip}>
                          {capability}
                        </code>
                      ))}
                    </span>
                    {limits !== '' && <span className={styles.limit}>Limited to {limits}</span>}
                  </TableCell>
                  <TableCell>
                    {token.last_used_at === null ? (
                      <span className={styles.muted}>Never used</span>
                    ) : (
                      `Used ${ago(token.last_used_at)}`
                    )}
                  </TableCell>
                  <TableCell>
                    <span className={styles.actions}>
                      {status === 'Active' ? (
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
                        <span className={styles.muted}>{status}</span>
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
