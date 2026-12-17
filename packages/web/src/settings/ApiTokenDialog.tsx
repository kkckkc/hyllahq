import { capabilityDescription, capabilityLabel } from '../i18n/labels';
import { format, t } from '../i18n/i18n';
import type { CreatedApiToken } from '@hyllahq/api-types/apiTokensContract';
import { CAPABILITIES, type Capability } from '@hyllahq/api-types/permissions';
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
import { useAccess } from '../auth/workspaceAccess';
import { api } from '../lib/apiClient';
import { LimitFields } from '../members/LimitFields';
import { isLimited, type Limit, noLimit } from '../members/limits';
import { rolesQuery } from '../members/roleQueries';
import { apiTokensQuery } from './apiTokenQueries';
import { serviceAccountsQuery, serviceAccountTokensQuery } from './serviceAccountQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ApiTokensPage.module.css';
import { accountAccess, mayHold, reachOf } from './tokenScope';

const PROPOSING: Capability[] = ['workspace.view', 'data.view', 'data.edit'];

/** Adds the MCP server of the token's workspace to Claude Code; other clients take the same. */
const agentCommand = ({ workspace, token }: CreatedApiToken) =>
  `claude mcp add --transport http hyllahq ${window.location.origin}/api/workspaces/` +
  `${encodeURIComponent(workspace)}/mcp --header "Authorization: Bearer ${token}"`;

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
  const [limit, setLimit] = useState<Limit>(noLimit);
  const [proposeOnly, setProposeOnly] = useState(false);
  const [expires, setExpires] = useState('');
  const [created, setCreated] = useState<CreatedApiToken | null>(null);
  const [error, setError] = useState<unknown>(null);

  // A token can hold only what its owner holds: the user, or the roles of the account
  const userAccess = useAccess();
  const roles = useQuery({
    ...rolesQuery(workspace),
    enabled: account !== undefined
  });
  const owner =
    account === undefined ? userAccess : roles.data && accountAccess(account, roles.data);
  const allowed = (capability: Capability) =>
    owner !== undefined && mayHold(owner, capability, limit);
  const permitted = capabilities.filter(allowed);
  // Editing records needs seeing them
  const chosen = permitted.includes('data.view')
    ? permitted
    : permitted.filter(c => c !== 'data.edit' && c !== 'data.approve');
  // A token that proposes changes has a fixed set of capabilities
  const mayPropose = PROPOSING.every(allowed);
  const proposing = proposeOnly && mayPropose;
  const selected = proposing ? PROPOSING : chosen;
  // Every token needs to enter the workspace, for all that it is limited to
  const uncovered = owner !== undefined && !allowed('workspace.view');

  const create = useMutation({
    mutationFn: () => {
      const request = {
        name,
        workspace,
        capabilities: selected,
        ...limit,
        propose_only: proposing,
        // The date picker gives a day; the token works through the end of it
        expires_at: expires === '' ? null : format().endOfDay(expires).toISOString()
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
    setCapabilities(current =>
      on ? [...current, capability] : current.filter(c => c !== capability)
    );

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
              ? t('settings.tokenCreated')
              : account === undefined
                ? t('settings.newApiToken')
                : t('settings.newTokenFor', { account: account.display_name })}
          </DialogTitle>
          <DialogDescription>
            {created
              ? t('settings.copyTheTokenNowIt')
              : account === undefined
                ? t('settings.forASystemThatSigns')
                : t('settings.theSystemSignsInAs')}
          </DialogDescription>
        </DialogHeader>
        {created ? (
          <>
            <DialogBody>
              <Field>
                <FieldLabel>{created.name}</FieldLabel>
                <Input readOnly value={created.token} onFocus={event => event.target.select()} />
              </Field>
              <Field>
                <FieldLabel>{t('settings.connectAnAgent')}</FieldLabel>
                <Input
                  readOnly
                  value={agentCommand(created)}
                  onFocus={event => event.target.select()}
                />
                <p className={styles.muted}>{t('settings.thisAddsTheMcpServer')}</p>
              </Field>
            </DialogBody>
            <DialogActions>
              <Button
                type="button"
                variant="ghost"
                tone="neutral"
                onClick={() => void navigator.clipboard.writeText(created.token)}
              >
                {t('common.copy')}
              </Button>
              <Button type="button" onClick={onClose}>
                {t('common.done')}
              </Button>
            </DialogActions>
          </>
        ) : (
          <DialogForm onSubmit={submit}>
            <DialogBody>
              <Field>
                <FieldLabel>{t('common.name')}</FieldLabel>
                <Input
                  required
                  maxLength={100}
                  value={name}
                  onChange={event => setName(event.target.value)}
                />
              </Field>
              <fieldset className={styles.limitTo}>
                <legend>{t('settings.limitTo')}</legend>
                <LimitFields
                  limit={limit}
                  reach={owner && reachOf(owner)}
                  onChange={changed => setLimit(current => ({ ...current, ...changed }))}
                />
                <p className={styles.muted}>{t('settings.onlyAccessToRecordsCan')}</p>
              </fieldset>
              {uncovered && (
                <p className={dialogStyles.error} role="alert">
                  {isLimited(limit)
                    ? t('settings.noRoleCoversThisCombination')
                    : t('settings.chooseWhatToLimitThe')}
                </p>
              )}
              <Checkbox checked={proposing} disabled={!mayPropose} onCheckedChange={setProposeOnly}>
                {t('settings.proposeChangesOnly')}
              </Checkbox>
              {CAPABILITIES.map(capability => (
                <Checkbox
                  key={capability}
                  checked={selected.includes(capability)}
                  disabled={
                    proposing ||
                    !allowed(capability) ||
                    capability === 'workspace.view' ||
                    ((capability === 'data.edit' || capability === 'data.approve') &&
                      !selected.includes('data.view'))
                  }
                  onCheckedChange={on => toggle(capability, on)}
                >
                  {capabilityLabel(capability)}: {capabilityDescription(capability)}
                </Checkbox>
              ))}
              <Field>
                <FieldLabel>{t('settings.expiresOptional')}</FieldLabel>
                <Input
                  type="date"
                  value={expires}
                  min={format().dayKey(new Date())}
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
                {t('common.cancel')}
              </Button>
              <Button
                type="submit"
                disabled={create.isPending || name.trim() === '' || !allowed('workspace.view')}
              >
                {t('settings.createToken')}
              </Button>
            </DialogActions>
          </DialogForm>
        )}
      </DialogContent>
    </Dialog>
  );
};
