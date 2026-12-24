import type { Channel } from '@hyllahq/api-types/channelsContract';
import { targetTemplateProblem } from '@hyllahq/api-types/gs1DigitalLink';
import type { DigitalLinkSettings } from '@hyllahq/api-types/passportContract';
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
import { Button } from '@hyllahq/components/Button';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { PassportAccessSection } from './PassportAccessSection';
import { PassportRegistrySection } from './PassportRegistrySection';
import { passportQuery, qrDownloadUrl, useSavePassport } from './passportQueries';
import styles from './ChannelsPage.module.css';

type Draft = {
  enabled: boolean;
  public: boolean;
  digital_link: DigitalLinkSettings;
  serial_items: boolean;
};

const Editor = ({
  channel,
  draft,
  setDraft,
  onAccessCodes,
  onRegistry,
  onClose
}: {
  channel: Channel;
  /** What is not saved yet; kept by the dialog while another part of it is shown */
  draft: Draft | null;
  setDraft: (draft: Draft) => void;
  onAccessCodes: () => void;
  onRegistry: () => void;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const settings = useQuery(passportQuery(workspace, channel.code));
  const save = useSavePassport(workspace, channel.code);
  const attributes = useQuery(attributesQuery(workspace));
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

  const link = current.digital_link;
  const setLink = (change: Partial<DigitalLinkSettings>) =>
    setDraft({ ...current, digital_link: { ...link, ...change } });
  const textAttributes = (attributes.data ?? []).filter(
    attribute => attribute.type === 'text' && !attribute.scopable && !attribute.localizable
  );
  const targetProblem =
    link.target_template === null ? null : targetTemplateProblem(link.target_template);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate(
      {
        enabled: current.enabled,
        public: current.public,
        digital_link: current.digital_link,
        serial_items: current.serial_items
      },
      { onSuccess: onClose }
    );
  };
  const links = `${window.location.origin}/api/public/passport/${encodeURIComponent(workspace)}/${encodeURIComponent(channel.code)}/`;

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
          <code>{`${links}{${t('channels.passportRecordId')}}[/page]`}</code>
        )}
        <label className={styles.inline}>
          <input
            type="checkbox"
            checked={current.enabled && current.serial_items}
            disabled={!current.enabled}
            onChange={event =>
              setDraft({
                ...current,
                serial_items: event.target.checked,
                // The serial in a link is then that of the item
                digital_link: event.target.checked ? { ...link, serial_attribute: null } : link
              })
            }
          />
          {t('channels.passportSerialItems')}
        </label>
        <span className={styles.muted}>{t('channels.passportSerialItemsHint')}</span>
        {current.enabled && (
          <div>
            <Button type="button" variant="ghost" tone="neutral" size="sm" onClick={onAccessCodes}>
              {t('channels.accessCodes')}
            </Button>
            <Button type="button" variant="ghost" tone="neutral" size="sm" onClick={onRegistry}>
              {t('channels.euRegistry')}
            </Button>
          </div>
        )}
        {current.enabled && (
          <fieldset className={styles.fieldset}>
            <legend>{t('channels.digitalLink')}</legend>
            <span className={styles.muted}>{t('channels.digitalLinkHint')}</span>
            {(
              [
                ['gtin_attribute', 'channels.linkGtin'],
                ['batch_attribute', 'channels.linkBatch'],
                ['serial_attribute', 'channels.linkSerial']
              ] as const
            ).map(([field, label]) => (
              <label key={field} className={styles.inline}>
                {t(label)}
                <select
                  className={styles.select}
                  value={link[field] ?? ''}
                  disabled={field === 'serial_attribute' && current.serial_items}
                  onChange={event => setLink({ [field]: event.target.value || null })}
                >
                  <option value="">{t('channels.linkNone')}</option>
                  {textAttributes.map(attribute => (
                    <option key={attribute.id} value={attribute.code}>
                      {attribute.label}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <label className={styles.inline}>
              {t('channels.linkTarget')}
              <input
                type="url"
                className={styles.select}
                placeholder="https://brand.example/p/{gtin}/{batch}"
                value={link.target_template ?? ''}
                onChange={event => setLink({ target_template: event.target.value || null })}
              />
            </label>
            <span className={styles.muted}>{t('channels.linkTargetHint')}</span>
            {targetProblem !== null && (
              <p className={dialogStyles.error} role="alert">
                {targetProblem}
              </p>
            )}
            {link.gtin_attribute !== null && (
              <a href={qrDownloadUrl(workspace, channel.code)} download>
                {t('channels.downloadQrCodes')}
              </a>
            )}
          </fieldset>
        )}
        {save.error && (
          <p className={dialogStyles.error} role="alert">
            {errorMessage(save.error)}
          </p>
        )}
      </DialogBody>
      <DialogActions>
        <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
        <DialogConfirm type="submit" disabled={save.isPending || targetProblem !== null}>
          {t('common.save')}
        </DialogConfirm>
      </DialogActions>
    </DialogForm>
  );
};

const PARTS = {
  settings: ['channels.passportFor', 'channels.passportDescription'],
  codes: ['channels.accessCodesFor', 'channels.accessCodesDescription'],
  registry: ['channels.euRegistryFor', 'channels.euRegistryDescription']
} as const;

export const PassportDialog = ({ channel, onClose }: { channel: Channel; onClose: () => void }) => {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [part, setPart] = useState<keyof typeof PARTS>('settings');
  const [title, description] = PARTS[part];
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className={part === 'settings' ? undefined : styles.wide}>
        <DialogHeader>
          <DialogTitle>{t(title, { channel: channel.label })}</DialogTitle>
          <DialogDescription>{t(description)}</DialogDescription>
        </DialogHeader>
        {part === 'codes' ? (
          <PassportAccessSection channel={channel} onBack={() => setPart('settings')} />
        ) : part === 'registry' ? (
          <PassportRegistrySection channel={channel} onBack={() => setPart('settings')} />
        ) : (
          <Editor
            channel={channel}
            draft={draft}
            setDraft={setDraft}
            onAccessCodes={() => setPart('codes')}
            onRegistry={() => setPart('registry')}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
};
