import { CONTENT_KINDS, type ContentKind, type Channel } from '@hyllahq/api-types/channelsContract';
import type { BulkSelection } from '@hyllahq/api-types/bulkActionsContract';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { channelsQuery } from '../channels/channelQueries';
import { localesQuery } from '../locales/localeQueries';
import { api } from '../lib/apiClient';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Ai.module.css';

export const hasContentGeneration = (channel: Channel) =>
  CONTENT_KINDS.some(kind => channel.content_generation?.[kind] != null);

export const GenerateContentDialog = ({
  selection,
  selectionLabel,
  initialChannel,
  initialLocale,
  onClose
}: {
  selection: BulkSelection;
  selectionLabel: string;
  initialChannel?: string;
  initialLocale?: string | null;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const channels = (useQuery(channelsQuery(workspace)).data ?? []).filter(hasContentGeneration);
  const locales = useQuery(localesQuery(workspace)).data ?? [];
  const [channelCode, setChannelCode] = useState(initialChannel ?? '');
  const [localeCode, setLocaleCode] = useState(initialLocale ?? '');
  const [excluded, setExcluded] = useState<ContentKind[]>([]);
  const [instructions, setInstructions] = useState('');
  const [missingOnly, setMissingOnly] = useState(true);
  const channel = channels.find(item => item.code === channelCode) ?? channels[0];
  const channelLocales = locales.filter(
    locale => locale.enabled && channel?.locale_codes.includes(locale.code)
  );
  const locale = channelLocales.find(item => item.code === localeCode) ?? channelLocales[0];
  const kinds = CONTENT_KINDS.filter(
    kind => channel?.content_generation?.[kind] && !excluded.includes(kind)
  );
  const start = useMutation({
    mutationFn: () =>
      api.ai.generateContent({
        workspace,
        selection,
        channel: channel!.code,
        locale: locale!.code,
        kinds,
        instructions: instructions.trim() === '' ? null : instructions.trim(),
        missing_only: missingOnly
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['transfers', workspace] })
  });
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('ai.generateContent')}</DialogTitle>
          <DialogDescription>{selectionLabel}</DialogDescription>
        </DialogHeader>
        {start.data ? (
          <>
            <DialogBody>
              <p role="status">{t('ai.generationStarted')}</p>
            </DialogBody>
            <DialogActions>
              <Button variant="outline" onClick={onClose}>
                {t('common.close')}
              </Button>
              <Link to="/$workspace/jobs" params={{ workspace }} search={{ run: start.data.id }}>
                <Button>{t('catalog.openInJobs')}</Button>
              </Link>
            </DialogActions>
          </>
        ) : (
          <>
            <DialogBody>
              <Field>
                <FieldLabel>{t('common.channel')}</FieldLabel>
                <select
                  className={styles.select}
                  aria-label={t('common.channel')}
                  value={channel?.code ?? ''}
                  onChange={event => {
                    setChannelCode(event.target.value);
                    setExcluded([]);
                  }}
                >
                  {channels.map(item => (
                    <option key={item.code} value={item.code}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field>
                <FieldLabel>{t('common.locale')}</FieldLabel>
                <select
                  className={styles.select}
                  aria-label={t('common.locale')}
                  value={locale?.code ?? ''}
                  onChange={event => setLocaleCode(event.target.value)}
                >
                  {channelLocales.map(item => (
                    <option key={item.code} value={item.code}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </Field>
              {CONTENT_KINDS.filter(kind => channel?.content_generation?.[kind]).map(kind => (
                <label key={kind}>
                  <input
                    type="checkbox"
                    checked={!excluded.includes(kind)}
                    onChange={event =>
                      setExcluded(
                        event.target.checked
                          ? excluded.filter(item => item !== kind)
                          : [...excluded, kind]
                      )
                    }
                  />
                  {t(`ai.contentKind.${kind}`)}
                </label>
              ))}
              <Field>
                <FieldLabel>{t('ai.instructions')}</FieldLabel>
                <textarea
                  className={styles.textarea}
                  aria-label={t('ai.instructions')}
                  maxLength={2000}
                  value={instructions}
                  onChange={event => setInstructions(event.target.value)}
                />
              </Field>
              <label>
                <input
                  type="checkbox"
                  checked={missingOnly}
                  onChange={event => setMissingOnly(event.target.checked)}
                />
                {t('ai.generateMissingOnly')}
              </label>
              <p className={styles.muted}>{t('ai.generationReviewHint')}</p>
              {start.error && <p role="alert">{errorMessage(start.error)}</p>}
            </DialogBody>
            <DialogActions>
              <Button variant="outline" onClick={onClose}>
                {t('common.cancel')}
              </Button>
              <Button
                disabled={!channel || !locale || kinds.length === 0 || start.isPending}
                onClick={() => start.mutate()}
              >
                {t('ai.start')}
              </Button>
            </DialogActions>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};
