import type { Channel } from '@hyllahq/api-types/channelsContract';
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
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { passportQuery, useSavePassport } from './passportQueries';
import styles from './ChannelsPage.module.css';

const Editor = ({ channel, onClose }: { channel: Channel; onClose: () => void }) => {
  const workspace = useWorkspaceId();
  const settings = useQuery(passportQuery(workspace, channel.code));
  const save = useSavePassport(workspace, channel.code);
  const [draft, setDraft] = useState<{ enabled: boolean; public: boolean } | null>(null);
  const current = draft ?? settings.data ?? null;

  if (current === null) {
    return (
      <DialogBody>
        {settings.error ? (
          <p className={dialogStyles.error} role="alert">
            {errorMessage(settings.error)}
          </p>
        ) : (
          t('common.loading')
        )}
      </DialogBody>
    );
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate({ enabled: current.enabled, public: current.public }, { onSuccess: onClose });
  };
  const link = `${window.location.origin}/api/public/passport/${encodeURIComponent(workspace)}/${encodeURIComponent(channel.code)}/`;

  return (
    <DialogForm onSubmit={submit}>
      <DialogBody>
        <label className={styles.inline}>
          <input
            type="checkbox"
            checked={current.enabled}
            onChange={event => setDraft({ ...current, enabled: event.target.checked })}
          />
          {t('channels.passportEnabled')}
        </label>
        <span className={styles.muted}>{t('channels.passportEnabledHint')}</span>
        <label className={styles.inline}>
          <input
            type="checkbox"
            checked={current.enabled && current.public}
            disabled={!current.enabled}
            onChange={event => setDraft({ ...current, public: event.target.checked })}
          />
          {t('channels.passportPublic')}
        </label>
        <span className={styles.muted}>{t('channels.passportPublicHint')}</span>
        {current.enabled && current.public && (
          <code>{`${link}{${t('channels.passportRecordId')}}[/page]`}</code>
        )}
        {save.error && (
          <p className={dialogStyles.error} role="alert">
            {errorMessage(save.error)}
          </p>
        )}
      </DialogBody>
      <DialogActions>
        <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {t('common.save')}
        </Button>
      </DialogActions>
    </DialogForm>
  );
};

export const PassportDialog = ({ channel, onClose }: { channel: Channel; onClose: () => void }) => (
  <Dialog open onOpenChange={open => !open && onClose()}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{t('channels.passportFor', { channel: channel.label })}</DialogTitle>
        <DialogDescription>{t('channels.passportDescription')}</DialogDescription>
      </DialogHeader>
      <Editor channel={channel} onClose={onClose} />
    </DialogContent>
  </Dialog>
);
