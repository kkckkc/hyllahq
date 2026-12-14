import { rich } from '../i18n/rich';
import { ago } from '../lib/ago';
import { format, t } from '../i18n/i18n';
import type { Webhook, WebhookDelivery } from '@hyllahq/api-types/webhooksContract';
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
import { MoreIcon, TrashIcon } from '@hyllahq/components/icons';
import { Input } from '@hyllahq/components/Input';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@hyllahq/components/Menu';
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
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { currentUserQuery } from '../auth/session';
import { useCan } from '../auth/workspaceAccess';
import { api } from '../lib/apiClient';
import { membersQuery } from '../members/memberQueries';
import { PageHeader } from '../routes/PageHeader';
import { TOPIC_INFO, WebhookDialog } from './WebhookDialog';
import styles from './WebhooksPage.module.css';
import { SecretField } from './WebhookSecret';
import { eventsHeadQuery, webhookDeliveriesQuery, webhooksQuery } from './webhookQueries';

const STATUS: Record<Webhook['status'], { label: string; tone: string }> = {
  active: {
    get label() {
      return t('common.active2');
    },
    tone: 'success'
  },
  paused: {
    get label() {
      return t('settings.paused');
    },
    tone: 'muted'
  },
  failing: {
    get label() {
      return t('settings.failing');
    },
    tone: 'danger'
  }
};

/** How far the webhook has got, against the latest position of the workspace. */
const progress = (webhook: Webhook, head: number | undefined) => {
  if (head === undefined) return t('settings.atPosition', { position: webhook.position });
  const behind = head - webhook.position;
  return behind <= 0 ? t('settings.upToDate') : t('settings.changesBehind', { count: behind });
};

type Pending =
  | { kind: 'edit'; webhook: Webhook }
  | { kind: 'deliveries'; webhook: Webhook }
  | { kind: 'rewind'; webhook: Webhook }
  | { kind: 'delete'; webhook: Webhook }
  | { kind: 'secret'; secret: string };

export const WebhooksPage = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const { data: user } = useQuery(currentUserQuery);
  const isAdmin = useCan('members.manage');
  const webhooks = useQuery(webhooksQuery(workspace));
  const head = useQuery(eventsHeadQuery(workspace));
  const members = useQuery({ ...membersQuery(workspace), enabled: isAdmin });
  const [creating, setCreating] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['webhooks', workspace] });

  const update = useMutation({
    mutationFn: (input: { id: string; status: 'active' | 'paused' }) =>
      api.webhooks.update({ workspace, ...input }),
    onSuccess: refresh
  });
  const test = useMutation({
    mutationFn: (id: string) => api.webhooks.test({ workspace, id }),
    onSuccess: delivery => {
      setNotice(
        delivery.succeeded
          ? t('settings.testReceived', {
              status: delivery.status_code,
              duration: delivery.duration_ms
            })
          : t('settings.testFailed', { error: delivery.error })
      );
      void refresh();
    }
  });
  const rotate = useMutation({
    mutationFn: (id: string) => api.webhooks.rotateSecret({ workspace, id }),
    onSuccess: ({ secret }) => setPending({ kind: 'secret', secret })
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.webhooks.delete({ workspace, id }),
    onSuccess: refresh
  });

  const failure = webhooks.error ?? update.error ?? test.error ?? rotate.error ?? remove.error;
  const ownerName = (id: string) =>
    id === user?.id
      ? t('settings.you')
      : (members.data?.find(member => member.user_id === id)?.display_name ?? id);
  const act = (run: () => void) => {
    setNotice(null);
    for (const mutation of [update, test, rotate, remove]) mutation.reset();
    run();
  };

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('common.settings')}
        title={t('common.webhooks')}
        subtitle={t('settings.sendWhatChangesInThis')}
      >
        <Button onClick={() => setCreating(true)}>{t('settings.createWebhook')}</Button>
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {notice && <p role="status">{notice}</p>}
      {webhooks.data && webhooks.data.length === 0 && (
        <p className={styles.muted}>
          {rich(t('settings.noWebhooks'), {
            path: <code>/api/workspaces/{workspace}/events</code>
          })}
        </p>
      )}
      {webhooks.data && webhooks.data.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('settings.webhook')}</TableHead>
              <TableHead>{t('common.events')}</TableHead>
              <TableHead>{t('common.status')}</TableHead>
              <TableHead>{t('settings.lastDelivery')}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {webhooks.data.map(webhook => {
              const own = webhook.owner === user?.id;
              const status = STATUS[webhook.status];
              return (
                <TableRow key={webhook.id}>
                  <TableCell>
                    <span className={styles.stack}>
                      <span className={styles.name}>{webhook.name}</span>
                      <code className={styles.mono}>{webhook.url}</code>
                      {isAdmin && (
                        <span className={styles.muted}>
                          {t('settings.owner', { ownerName: ownerName(webhook.owner) })}
                        </span>
                      )}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className={styles.chips}>
                      {webhook.topics.map(topic => (
                        <span key={topic} className={styles.chip}>
                          {TOPIC_INFO[topic].label}
                        </span>
                      ))}
                      {[...webhook.catalogs, ...webhook.locales].map(limit => (
                        <code key={limit} className={styles.chip}>
                          {limit}
                        </code>
                      ))}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className={styles.stack}>
                      <span className={styles.status} data-tone={status.tone}>
                        {status.label}
                      </span>
                      <span className={styles.muted}>
                        {webhook.status_reason ?? progress(webhook, head.data?.position)}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className={styles.stack}>
                      {webhook.last_delivery_at === null ? (
                        <span className={styles.muted}>{t('settings.nothingDeliveredYet')}</span>
                      ) : (
                        t('settings.delivered', { ago: ago(webhook.last_delivery_at) })
                      )}
                      {webhook.failure_count > 0 && (
                        <span className={styles.error}>
                          {t('settings.failedAttempt', { count: webhook.failure_count })}
                          {webhook.last_error && `: ${webhook.last_error}`}
                        </span>
                      )}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className={styles.actions}>
                      <Button
                        variant="ghost"
                        tone="neutral"
                        size="sm"
                        onClick={() => setPending({ kind: 'deliveries', webhook })}
                      >
                        {t('settings.deliveries')}
                      </Button>
                      <Menu>
                        <MenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              tone="neutral"
                              size="sm"
                              aria-label={t('settings.actionsFor', { webhook: webhook.name })}
                            />
                          }
                        >
                          <MoreIcon />
                        </MenuTrigger>
                        <MenuContent align="end">
                          {webhook.status === 'active' ? (
                            <MenuItem
                              onClick={() =>
                                act(() =>
                                  update.mutate({
                                    id: webhook.id,
                                    status: 'paused'
                                  })
                                )
                              }
                            >
                              {t('settings.pause')}
                            </MenuItem>
                          ) : (
                            <MenuItem
                              onClick={() =>
                                act(() =>
                                  update.mutate({
                                    id: webhook.id,
                                    status: 'active'
                                  })
                                )
                              }
                            >
                              {t('settings.resume')}
                            </MenuItem>
                          )}
                          {own && (
                            <>
                              <MenuItem onClick={() => setPending({ kind: 'edit', webhook })}>
                                {t('common.edit')}
                              </MenuItem>
                              <MenuItem onClick={() => act(() => test.mutate(webhook.id))}>
                                {t('settings.sendTest')}
                              </MenuItem>
                              <MenuItem onClick={() => setPending({ kind: 'rewind', webhook })}>
                                {t('settings.changePosition')}
                              </MenuItem>
                              <MenuItem onClick={() => act(() => rotate.mutate(webhook.id))}>
                                {t('settings.newSigningSecret')}
                              </MenuItem>
                            </>
                          )}
                          <MenuSeparator />
                          <MenuItem
                            tone="danger"
                            icon={<TrashIcon />}
                            onClick={() => setPending({ kind: 'delete', webhook })}
                          >
                            {t('common.delete')}
                          </MenuItem>
                        </MenuContent>
                      </Menu>
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}

      {creating && <WebhookDialog onClose={() => setCreating(false)} />}
      {pending?.kind === 'edit' && (
        <WebhookDialog webhook={pending.webhook} onClose={() => setPending(null)} />
      )}
      {pending?.kind === 'deliveries' && (
        <DeliveriesDialog webhook={pending.webhook} onClose={() => setPending(null)} />
      )}
      {pending?.kind === 'rewind' && (
        <PositionDialog
          webhook={pending.webhook}
          head={head.data?.position}
          onClose={() => setPending(null)}
        />
      )}
      {pending?.kind === 'secret' && (
        <Dialog open onOpenChange={open => !open && setPending(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t('settings.newSigningSecret')}</DialogTitle>
              <DialogDescription>{t('settings.theOldSecretNoLonger')}</DialogDescription>
            </DialogHeader>
            <DialogBody>
              <SecretField secret={pending.secret} />
            </DialogBody>
            <DialogActions>
              <Button type="button" onClick={() => setPending(null)}>
                {t('common.done')}
              </Button>
            </DialogActions>
          </DialogContent>
        </Dialog>
      )}
      <AlertDialog
        open={pending?.kind === 'delete'}
        onOpenChange={open => !open && setPending(null)}
      >
        <AlertDialogContent>
          <AlertDialogTitle>
            {t('common.delete')}{' '}
            {pending?.kind === 'delete' ? pending.webhook.name : t('settings.webhook2')}?
          </AlertDialogTitle>
          <AlertDialogDescription>{t('settings.nothingMoreIsSentTo')}</AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<Button variant="ghost" tone="neutral" />}>
              {t('common.cancel')}
            </AlertDialogClose>
            <AlertDialogClose
              render={<Button tone="danger" />}
              onClick={() =>
                pending?.kind === 'delete' && act(() => remove.mutate(pending.webhook.id))
              }
            >
              {t('common.delete')}
            </AlertDialogClose>
          </AlertDialogActions>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

const DeliveriesDialog = ({ webhook, onClose }: { webhook: Webhook; onClose: () => void }) => {
  const workspace = useWorkspaceId();
  const deliveries = useQuery(webhookDeliveriesQuery(workspace, webhook.id));
  const describe = (delivery: WebhookDelivery) =>
    delivery.kind === 'ping'
      ? t('settings.test')
      : t('settings.eventsUpTo', {
          count: delivery.event_count,
          sequence: delivery.last_sequence
        });

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{t('settings.deliveriesTo', { webhook: webhook.name })}</DialogTitle>
          <DialogDescription>{t('settings.theLatestAttemptsNewestFirst')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {deliveries.error && <p role="alert">{errorMessage(deliveries.error)}</p>}
          {deliveries.data?.length === 0 && (
            <p className={styles.muted}>{t('settings.nothingSentYet')}</p>
          )}
          {deliveries.data && deliveries.data.length > 0 && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('common.when')}</TableHead>
                  <TableHead>{t('common.what')}</TableHead>
                  <TableHead>{t('common.result')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {deliveries.data.map(delivery => (
                  <TableRow key={delivery.id}>
                    <TableCell>{format().dateTime(delivery.created_at)}</TableCell>
                    <TableCell>
                      {describe(delivery)}
                      {delivery.attempt > 1 && (
                        <span className={styles.muted}>
                          {' '}
                          {t('settings.attempt', { attempt: delivery.attempt })}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <span className={delivery.succeeded ? undefined : styles.error}>
                        {delivery.succeeded
                          ? t('settings.inMs', {
                              status_code: delivery.status_code,
                              duration_ms: delivery.duration_ms
                            })
                          : (delivery.error ??
                            t('settings.failed', { status_code: delivery.status_code }))}
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </DialogBody>
        <DialogActions>
          <Button type="button" onClick={onClose}>
            {t('common.close')}
          </Button>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
};

/** Moves a webhook back to deliver again, or forward to skip to the latest change. */
const PositionDialog = ({
  webhook,
  head,
  onClose
}: {
  webhook: Webhook;
  head: number | undefined;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [position, setPosition] = useState(String(webhook.position));
  const move = useMutation({
    mutationFn: (to: number | 'head') =>
      api.webhooks.setPosition({ workspace, id: webhook.id, position: to }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['webhooks', workspace] });
      onClose();
    }
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    move.mutate(Number(position));
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('settings.changePosition')}</DialogTitle>
          <DialogDescription>
            {t('settings.everythingAfterThePositionIs')}
            {head !== undefined && t('settings.theLatestIs', { head })}.
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>{t('settings.position')}</FieldLabel>
              <Input
                type="number"
                min={0}
                max={head}
                required
                value={position}
                onChange={event => setPosition(event.target.value)}
              />
            </Field>
            {move.error && (
              <p className={styles.error} role="alert">
                {errorMessage(move.error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              tone="neutral"
              disabled={move.isPending}
              onClick={() => move.mutate('head')}
            >
              {t('settings.skipToLatest')}
            </Button>
            <Button type="submit" disabled={move.isPending || position === ''}>
              {t('settings.deliverFromHere')}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
