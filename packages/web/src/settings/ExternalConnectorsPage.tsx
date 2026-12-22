import type {
  ExternalConnectorBundle,
  ExternalConnectorInstallation
} from '@hyllahq/api-types/externalConnectorsContract';
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@hyllahq/components/AlertDialog';
import { Button } from '@hyllahq/components/Button';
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
import { MoreIcon } from '@hyllahq/components/icons';
import { Input } from '@hyllahq/components/Input';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@hyllahq/components/Menu';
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
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { aiUsageQuery, externalConnectorsQuery } from './externalConnectorQueries';
import styles from './ExternalConnectorsPage.module.css';
import pageStyles from './WebhooksPage.module.css';

export const ExternalConnectorsPage = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const connectors = useQuery(externalConnectorsQuery(workspace));
  const usage = useQuery(aiUsageQuery(workspace));
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<ExternalConnectorInstallation | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: externalConnectorsQuery(workspace).queryKey });
  const setEnabled = useMutation({
    mutationFn: (input: { code: string; enabled: boolean }) =>
      api.externalConnectors.setEnabled({ workspace, ...input }),
    onSuccess: refresh
  });
  const remove = useMutation({
    mutationFn: (code: string) => api.externalConnectors.remove({ workspace, code }),
    onSuccess: refresh
  });
  const run = useMutation({
    mutationFn: (input: { connector: string; direction: 'pull' | 'push' }) =>
      api.extensions.runConnector({ workspace, ...input }),
    onSuccess: ({ connector }) => setNotice(t('externalConnectors.runStarted', { connector }))
  });

  const failure = connectors.error ?? setEnabled.error ?? remove.error ?? run.error;
  const act = (start: () => void) => {
    setNotice(null);
    for (const mutation of [setEnabled, remove, run]) mutation.reset();
    start();
  };

  return (
    <div className={pageStyles.page}>
      <PageHeader
        eyebrow={t('common.settings')}
        title={t('externalConnectors.title')}
        subtitle={t('externalConnectors.subtitle')}
      >
        <Button onClick={() => setAdding(true)}>{t('externalConnectors.add')}</Button>
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {notice && <p role="status">{notice}</p>}
      {connectors.data?.length === 0 && (
        <p className={pageStyles.muted}>{t('externalConnectors.none')}</p>
      )}
      {connectors.data && connectors.data.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('externalConnectors.connector')}</TableHead>
              <TableHead>{t('externalConnectors.version')}</TableHead>
              <TableHead>{t('externalConnectors.hosts')}</TableHead>
              <TableHead>{t('externalConnectors.credential')}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {connectors.data.map(connector => (
              <TableRow key={connector.code}>
                <TableCell>
                  <span className={pageStyles.stack}>
                    <span className={pageStyles.name}>{connector.label}</span>
                    <code className={pageStyles.mono}>{connector.connector}</code>
                    {!connector.enabled && (
                      <span className={pageStyles.muted}>{t('externalConnectors.disabled')}</span>
                    )}
                  </span>
                </TableCell>
                <TableCell>{connector.bundle_version}</TableCell>
                <TableCell>
                  <span className={pageStyles.chips}>
                    {connector.approved_hosts.map(host => (
                      <code key={host} className={pageStyles.chip}>
                        {host}
                      </code>
                    ))}
                  </span>
                </TableCell>
                <TableCell>
                  {connector.has_credential
                    ? t('externalConnectors.stored')
                    : t('externalConnectors.notSet')}
                </TableCell>
                <TableCell>
                  <span className={pageStyles.actions}>
                    {connector.directions.includes('translate') && (
                      <code className={pageStyles.chip}>{t('externalConnectors.translates')}</code>
                    )}
                    {connector.directions.includes('ai') && (
                      <code className={pageStyles.chip}>{t('externalConnectors.aiProvider')}</code>
                    )}
                    {connector.directions.includes('rule') && (
                      <code className={pageStyles.chip}>{t('externalConnectors.rules')}</code>
                    )}
                    {connector.directions.includes('notify') && (
                      <code className={pageStyles.chip}>{t('externalConnectors.notifies')}</code>
                    )}
                    {connector.directions.includes('spellcheck') && (
                      <code className={pageStyles.chip}>{t('externalConnectors.spellchecks')}</code>
                    )}
                    {connector.directions.includes('dam') && (
                      <code className={pageStyles.chip}>{t('externalConnectors.dam')}</code>
                    )}
                    {connector.directions
                      .flatMap(direction =>
                        direction === 'pull' || direction === 'push' ? [direction] : []
                      )
                      .map(direction => (
                        <Button
                          key={direction}
                          variant="ghost"
                          tone="neutral"
                          size="sm"
                          disabled={!connector.enabled}
                          onClick={() =>
                            act(() => run.mutate({ connector: connector.connector, direction }))
                          }
                        >
                          {t(`externalConnectors.${direction}`)}
                        </Button>
                      ))}
                    <Menu>
                      <MenuTrigger
                        render={
                          <Button
                            variant="ghost"
                            tone="neutral"
                            size="sm"
                            aria-label={t('externalConnectors.actionsFor', {
                              connector: connector.label
                            })}
                          />
                        }
                      >
                        <MoreIcon />
                      </MenuTrigger>
                      <MenuContent align="end">
                        <MenuItem
                          onClick={() =>
                            act(() =>
                              setEnabled.mutate({
                                code: connector.code,
                                enabled: !connector.enabled
                              })
                            )
                          }
                        >
                          {connector.enabled
                            ? t('externalConnectors.disable')
                            : t('externalConnectors.enable')}
                        </MenuItem>
                        <MenuItem onClick={() => setRemoving(connector)}>
                          {t('externalConnectors.remove')}
                        </MenuItem>
                      </MenuContent>
                    </Menu>
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {usage.data && usage.data.length > 0 && (
        <>
          <h2>{t('externalConnectors.usageTitle')}</h2>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('externalConnectors.connector')}</TableHead>
                <TableHead>{t('externalConnectors.operation')}</TableHead>
                <TableHead>{t('externalConnectors.calls')}</TableHead>
                <TableHead>{t('externalConnectors.tokens')}</TableHead>
                <TableHead>{t('externalConnectors.cost')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {usage.data.map(total => (
                <TableRow
                  key={`${total.provider}/${total.operation}/${total.cost?.currency ?? ''}`}
                >
                  <TableCell>{total.provider}</TableCell>
                  <TableCell>{total.operation}</TableCell>
                  <TableCell>{total.calls}</TableCell>
                  <TableCell>
                    {t('externalConnectors.tokensValue', {
                      input: total.input_tokens,
                      output: total.output_tokens
                    })}
                  </TableCell>
                  <TableCell>
                    {total.cost ? `${total.cost.amount.toFixed(4)} ${total.cost.currency}` : '–'}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}
      {adding && <AddDialog onClose={() => setAdding(false)} />}
      <AlertDialog open={removing !== null} onOpenChange={open => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogTitle>
            {t('externalConnectors.removeTitle', { connector: removing?.label ?? '' })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t('externalConnectors.removeDescription')}
          </AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<Button variant="ghost" tone="neutral" />}>
              {t('common.cancel')}
            </AlertDialogClose>
            <AlertDialogClose
              render={<Button tone="danger" />}
              onClick={() => removing && act(() => remove.mutate(removing.code))}
            >
              {t('externalConnectors.remove')}
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

/** Two steps: upload the bundle, then install it with the hosts, settings and credential. */
const AddDialog = ({ onClose }: { onClose: () => void }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [manifestText, setManifestText] = useState('');
  const [source, setSource] = useState('');
  const [bundle, setBundle] = useState<ExternalConnectorBundle | null>(null);
  const [hosts, setHosts] = useState('');
  const [config, setConfig] = useState<Record<string, string>>({});
  const [credential, setCredential] = useState('');
  const [error, setError] = useState<unknown>(null);

  const upload = useMutation({
    mutationFn: () => {
      let manifest: unknown;
      try {
        manifest = JSON.parse(manifestText);
      } catch {
        throw new Error(t('externalConnectors.invalidManifest'));
      }
      return api.externalConnectors.uploadBundle({
        workspace,
        manifest: manifest as ExternalConnectorBundle['manifest'],
        source
      });
    },
    onSuccess: uploaded => {
      setBundle(uploaded);
      setHosts(uploaded.manifest.allowed_hosts.join('\n'));
    },
    onError: setError
  });
  const install = useMutation({
    mutationFn: (uploaded: ExternalConnectorBundle) =>
      api.externalConnectors.install({
        workspace,
        code: uploaded.code,
        bundle_id: uploaded.id,
        enabled: true,
        approved_hosts: hosts
          .split('\n')
          .map(host => host.trim())
          .filter(host => host !== ''),
        config,
        ...(credential === '' ? {} : { credential })
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: externalConnectorsQuery(workspace).queryKey
      });
      onClose();
    },
    onError: setError
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (bundle) install.mutate(bundle);
    else upload.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('externalConnectors.dialogTitle')}</DialogTitle>
          <DialogDescription>
            {bundle
              ? t('externalConnectors.installDescription')
              : t('externalConnectors.uploadDescription')}
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            {bundle ? (
              <>
                <Field>
                  <FieldLabel>{t('externalConnectors.approvedHosts')}</FieldLabel>
                  <textarea
                    className={styles.textarea}
                    value={hosts}
                    onChange={event => setHosts(event.target.value)}
                  />
                  <span className={pageStyles.muted}>
                    {t('externalConnectors.declaredHosts', {
                      hosts: bundle.manifest.allowed_hosts.join(', ')
                    })}
                  </span>
                </Field>
                {bundle.manifest.config_fields.map(field => (
                  <Field key={field.key}>
                    <FieldLabel>{field.label}</FieldLabel>
                    <Input
                      required={field.required}
                      value={config[field.key] ?? ''}
                      onChange={event =>
                        setConfig(current => ({ ...current, [field.key]: event.target.value }))
                      }
                    />
                  </Field>
                ))}
                <Field>
                  <FieldLabel>{t('externalConnectors.credential')}</FieldLabel>
                  <Input
                    type="password"
                    autoComplete="off"
                    value={credential}
                    onChange={event => setCredential(event.target.value)}
                  />
                  <span className={pageStyles.muted}>{t('externalConnectors.credentialHint')}</span>
                </Field>
              </>
            ) : (
              <>
                <Field>
                  <FieldLabel>{t('externalConnectors.manifest')}</FieldLabel>
                  <textarea
                    required
                    className={styles.textarea}
                    value={manifestText}
                    onChange={event => setManifestText(event.target.value)}
                  />
                </Field>
                <Field>
                  <FieldLabel>{t('externalConnectors.source')}</FieldLabel>
                  <textarea
                    required
                    className={styles.textarea}
                    value={source}
                    onChange={event => setSource(event.target.value)}
                  />
                </Field>
              </>
            )}
            {error !== null && <p role="alert">{errorMessage(error)}</p>}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={upload.isPending || install.isPending}>
              {bundle ? t('externalConnectors.add') : t('externalConnectors.upload')}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
