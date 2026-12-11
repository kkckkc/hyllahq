import { EVENT_TOPICS, type EventTopic } from '@hyllahq/api-types/eventsContract';
import type { Webhook } from '@hyllahq/api-types/webhooksContract';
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
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { useCan } from '../auth/workspaceAccess';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { api } from '../lib/apiClient';
import { localesQuery } from '../locales/localeQueries';
import styles from './WebhooksPage.module.css';
import { SecretField } from './WebhookSecret';
import { webhooksQuery } from './webhookQueries';

export const TOPIC_INFO: Record<EventTopic, { label: string; description: string }> = {
  records: {
    label: 'Records',
    description: 'Created, changed and deleted records, their catalogs, relations and categories.'
  },
  values: {
    label: 'Values',
    description: 'Every value that is set, changed or removed.'
  },
  configuration: {
    label: 'Configuration',
    description: 'Attributes, entity types, families, locales, channels, catalogs and categories.'
  }
};

const toggled = <T,>(list: readonly T[], item: T, on: boolean) =>
  on ? [...list, item] : list.filter(entry => entry !== item);

/**
 * Creates a webhook, or edits one of your own. A new webhook's secret is shown once, here. An
 * empty list of catalogs or locales means all of those you can see.
 */
export const WebhookDialog = ({ webhook, onClose }: { webhook?: Webhook; onClose: () => void }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const canSeeRecords = useCan('data.view');
  const catalogs = useQuery({
    ...catalogsQuery(workspace),
    enabled: canSeeRecords
  });
  const locales = useQuery({
    ...localesQuery(workspace),
    enabled: canSeeRecords
  });
  const [name, setName] = useState(webhook?.name ?? '');
  const [url, setUrl] = useState(webhook?.url ?? '');
  const [topics, setTopics] = useState<EventTopic[]>(
    webhook?.topics ?? (canSeeRecords ? ['records', 'values'] : ['configuration'])
  );
  const [catalogCodes, setCatalogCodes] = useState<string[]>(webhook?.catalogs ?? []);
  const [localeCodes, setLocaleCodes] = useState<string[]>(webhook?.locales ?? []);
  const [start, setStart] = useState<'now' | 'beginning'>('now');
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  const save = useMutation({
    mutationFn: async () => {
      const definition = {
        name,
        url,
        topics,
        catalogs: catalogCodes,
        locales: localeCodes
      };
      if (webhook) {
        await api.webhooks.update({ workspace, id: webhook.id, ...definition });
        return null;
      }
      return (await api.webhooks.create({ workspace, ...definition, start })).secret;
    },
    onSuccess: created => {
      void queryClient.invalidateQueries({
        queryKey: webhooksQuery(workspace).queryKey
      });
      if (created === null) onClose();
      else setSecret(created);
    },
    onError: setError
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {secret ? 'Webhook created' : webhook ? 'Edit webhook' : 'New webhook'}
          </DialogTitle>
          <DialogDescription>
            {secret
              ? 'Copy the signing secret now. It is not shown again.'
              : 'Changes in this workspace are posted to the URL, in order, and retried until it accepts them. It sees no more than you can.'}
          </DialogDescription>
        </DialogHeader>
        {secret ? (
          <>
            <DialogBody>
              <SecretField secret={secret} />
            </DialogBody>
            <DialogActions>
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
              <Field>
                <FieldLabel>URL</FieldLabel>
                <Input
                  required
                  type="url"
                  placeholder="https://example.com/hyllahq"
                  value={url}
                  onChange={event => setUrl(event.target.value)}
                />
              </Field>
              <fieldset className={styles.fieldset}>
                <legend>Events</legend>
                {EVENT_TOPICS.map(topic => (
                  <Checkbox
                    key={topic}
                    checked={topics.includes(topic)}
                    disabled={topic !== 'configuration' && !canSeeRecords}
                    onCheckedChange={on => setTopics(current => toggled(current, topic, on))}
                  >
                    {TOPIC_INFO[topic].label}: {TOPIC_INFO[topic].description}
                  </Checkbox>
                ))}
              </fieldset>
              {canSeeRecords && (catalogs.data?.length ?? 0) > 0 && (
                <fieldset className={styles.fieldset}>
                  <legend>Only records in these catalogs (none for all you can see)</legend>
                  {catalogs.data!.map(catalog => (
                    <Checkbox
                      key={catalog.code}
                      checked={catalogCodes.includes(catalog.code)}
                      onCheckedChange={on =>
                        setCatalogCodes(current => toggled(current, catalog.code, on))
                      }
                    >
                      {catalog.label}
                    </Checkbox>
                  ))}
                </fieldset>
              )}
              {canSeeRecords && (locales.data?.length ?? 0) > 0 && (
                <fieldset className={styles.fieldset}>
                  <legend>Only values at these locales (none for all you can see)</legend>
                  {locales.data!.map(locale => (
                    <Checkbox
                      key={locale.code}
                      checked={localeCodes.includes(locale.code)}
                      onCheckedChange={on =>
                        setLocaleCodes(current => toggled(current, locale.code, on))
                      }
                    >
                      {locale.label} <code>{locale.code}</code>
                    </Checkbox>
                  ))}
                </fieldset>
              )}
              {!webhook && (
                <fieldset className={styles.fieldset}>
                  <legend>Start with</legend>
                  <Checkbox
                    checked={start === 'beginning'}
                    onCheckedChange={on => setStart(on ? 'beginning' : 'now')}
                  >
                    Everything that has changed so far, not only what changes from now on
                  </Checkbox>
                </fieldset>
              )}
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
                disabled={
                  save.isPending || name.trim() === '' || url.trim() === '' || topics.length === 0
                }
              >
                {webhook ? 'Save' : 'Create webhook'}
              </Button>
            </DialogActions>
          </DialogForm>
        )}
      </DialogContent>
    </Dialog>
  );
};
