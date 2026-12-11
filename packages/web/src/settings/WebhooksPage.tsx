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

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const ago = (value: string) => {
  const seconds = Math.round((new Date(value).getTime() - Date.now()) / 1000);
  for (const [unit, size] of [
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60]
  ] as const) {
    if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit);
  }
  return 'just now';
};

const STATUS: Record<Webhook['status'], { label: string; tone: string }> = {
  active: { label: 'Active', tone: 'success' },
  paused: { label: 'Paused', tone: 'muted' },
  failing: { label: 'Failing', tone: 'danger' }
};

/** How far the webhook has got, against the latest position of the workspace. */
const progress = (webhook: Webhook, head: number | undefined) => {
  if (head === undefined) return `At ${webhook.position}`;
  const behind = head - webhook.position;
  return behind <= 0 ? 'Up to date' : `${behind} change${behind === 1 ? '' : 's'} behind`;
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
          ? `The test was received (${delivery.status_code}, ${delivery.duration_ms} ms).`
          : `The test failed: ${delivery.error}`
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
      ? 'You'
      : (members.data?.find(member => member.user_id === id)?.display_name ?? id);
  const act = (run: () => void) => {
    setNotice(null);
    for (const mutation of [update, test, rotate, remove]) mutation.reset();
    run();
  };

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow="Settings"
        title="Webhooks"
        subtitle="Send what changes in this workspace to another system as it happens. Deliveries are signed, in order, and retried until they are received."
      >
        <Button onClick={() => setCreating(true)}>Create webhook</Button>
      </PageHeader>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {notice && <p role="status">{notice}</p>}
      {webhooks.data && webhooks.data.length === 0 && (
        <p className={styles.muted}>
          There are no webhooks. Systems can also read the change feed at{' '}
          <code>/api/workspaces/{workspace}/events</code> with an API token.
        </p>
      )}
      {webhooks.data && webhooks.data.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Webhook</TableHead>
              <TableHead>Events</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Last delivery</TableHead>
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
                        <span className={styles.muted}>Owner: {ownerName(webhook.owner)}</span>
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
                        <span className={styles.muted}>Nothing delivered yet</span>
                      ) : (
                        `Delivered ${ago(webhook.last_delivery_at)}`
                      )}
                      {webhook.failure_count > 0 && (
                        <span className={styles.error}>
                          {webhook.failure_count} failed attempt
                          {webhook.failure_count === 1 ? '' : 's'}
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
                        Deliveries
                      </Button>
                      <Menu>
                        <MenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              tone="neutral"
                              size="sm"
                              aria-label={`Actions for ${webhook.name}`}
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
                              Pause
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
                              Resume
                            </MenuItem>
                          )}
                          {own && (
                            <>
                              <MenuItem onClick={() => setPending({ kind: 'edit', webhook })}>
                                Edit
                              </MenuItem>
                              <MenuItem onClick={() => act(() => test.mutate(webhook.id))}>
                                Send test
                              </MenuItem>
                              <MenuItem onClick={() => setPending({ kind: 'rewind', webhook })}>
                                Change position
                              </MenuItem>
                              <MenuItem onClick={() => act(() => rotate.mutate(webhook.id))}>
                                New signing secret
                              </MenuItem>
                            </>
                          )}
                          <MenuSeparator />
                          <MenuItem
                            tone="danger"
                            icon={<TrashIcon />}
                            onClick={() => setPending({ kind: 'delete', webhook })}
                          >
                            Delete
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
              <DialogTitle>New signing secret</DialogTitle>
              <DialogDescription>
                The old secret no longer signs deliveries. Copy this one now; it is not shown again.
              </DialogDescription>
            </DialogHeader>
            <DialogBody>
              <SecretField secret={pending.secret} />
            </DialogBody>
            <DialogActions>
              <Button type="button" onClick={() => setPending(null)}>
                Done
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
            Delete {pending?.kind === 'delete' ? pending.webhook.name : 'webhook'}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            Nothing more is sent to it. The receiver can still catch up from the change feed.
          </AlertDialogDescription>
          <AlertDialogActions>
            <AlertDialogClose render={<Button variant="ghost" tone="neutral" />}>
              Cancel
            </AlertDialogClose>
            <AlertDialogClose
              render={<Button tone="danger" />}
              onClick={() =>
                pending?.kind === 'delete' && act(() => remove.mutate(pending.webhook.id))
              }
            >
              Delete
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
      ? 'Test'
      : `${delivery.event_count} event${delivery.event_count === 1 ? '' : 's'} up to ${delivery.last_sequence}`;

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>Deliveries to {webhook.name}</DialogTitle>
          <DialogDescription>The latest attempts, newest first.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {deliveries.error && <p role="alert">{errorMessage(deliveries.error)}</p>}
          {deliveries.data?.length === 0 && <p className={styles.muted}>Nothing sent yet.</p>}
          {deliveries.data && deliveries.data.length > 0 && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When</TableHead>
                  <TableHead>What</TableHead>
                  <TableHead>Result</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {deliveries.data.map(delivery => (
                  <TableRow key={delivery.id}>
                    <TableCell>{new Date(delivery.created_at).toLocaleString()}</TableCell>
                    <TableCell>
                      {describe(delivery)}
                      {delivery.attempt > 1 && (
                        <span className={styles.muted}> · attempt {delivery.attempt}</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <span className={delivery.succeeded ? undefined : styles.error}>
                        {delivery.succeeded
                          ? `${delivery.status_code} in ${delivery.duration_ms} ms`
                          : (delivery.error ?? `Failed (${delivery.status_code})`)}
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
            Close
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
          <DialogTitle>Change position</DialogTitle>
          <DialogDescription>
            Everything after the position is delivered again. 0 is the very start
            {head !== undefined && `; the latest is ${head}`}.
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>Position</FieldLabel>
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
              Cancel
            </Button>
            <Button
              type="button"
              variant="ghost"
              tone="neutral"
              disabled={move.isPending}
              onClick={() => move.mutate('head')}
            >
              Skip to latest
            </Button>
            <Button type="submit" disabled={move.isPending || position === ''}>
              Deliver from here
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
