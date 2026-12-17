import { ago } from '../lib/ago';
import { format, t } from '../i18n/i18n';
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

const day = (value: string | null) => (value === null ? null : format().date(value));

const statusOf = (token: ApiToken) => {
  if (token.revoked_at !== null) return 'revoked';
  if (token.expires_at !== null && new Date(token.expires_at) <= new Date()) return 'expired';
  return 'active';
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
        eyebrow={t('common.settings')}
        title={t('common.apiTokens')}
        subtitle={t('settings.letASystemSignIn')}
      >
        <Button onClick={() => setCreating(true)}>{t('settings.createToken')}</Button>
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {tokens.data && tokens.data.length === 0 && (
        <p className={styles.muted}>{t('settings.youHaveNoApiTokens')}</p>
      )}
      {tokens.data && tokens.data.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('settings.token')}</TableHead>
              <TableHead>{t('common.permissions')}</TableHead>
              <TableHead>{t('settings.lastUsed')}</TableHead>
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
                        {token.expires_at !== null &&
                          t('settings.expires', { day: day(token.expires_at) })}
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
                    {token.propose_only && (
                      <span className={styles.limit}>{t('settings.proposesChangesOnly')}</span>
                    )}
                    {limits !== '' && (
                      <span className={styles.limit}>{t('settings.limitedTo', { limits })}</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {token.last_used_at === null ? (
                      <span className={styles.muted}>{t('settings.neverUsed')}</span>
                    ) : (
                      t('settings.used', { ago: ago(token.last_used_at) })
                    )}
                  </TableCell>
                  <TableCell>
                    <span className={styles.actions}>
                      {status === 'active' ? (
                        <Button
                          variant="ghost"
                          tone="danger"
                          size="sm"
                          onClick={() => {
                            revoke.reset();
                            revoke.mutate(token.id);
                          }}
                        >
                          {t('common.revoke')}
                        </Button>
                      ) : (
                        <span className={styles.muted}>{t(`settings.tokenStatus_${status}`)}</span>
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
