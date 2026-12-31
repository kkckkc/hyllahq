import { t } from '../i18n/i18n';
import {
  ASSET_RULE_TYPES,
  DELIVERY_MODES,
  RENDITION_FITS,
  RENDITION_FORMATS
} from '@hyllahq/api-types/assetDeliveryContract';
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
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { Input } from '@hyllahq/components/Input';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { channelAssetsQuery, useSaveChannelAssets } from '../assets/channelAssetQueries';
import {
  type ConfigDraft,
  FIT_LABELS,
  FORMAT_LABELS,
  newRendition,
  newRule,
  parseDraft,
  RULE_TYPE_LABELS,
  toDraft
} from '../assets/channelAssetsDraft';
import { assetRolesQuery } from '../assets/entityAssetQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelsPage.module.css';
import { ChoiceSelect } from './ChoiceSelect';

const MODE_LABELS = {
  get file() {
    return t('channels.sendTheFile');
  },
  get link() {
    return t('channels.sendALink');
  }
};

const MODE_KINDS = {
  get video() {
    return t('common.video');
  },
  get document() {
    return t('common.documents');
  }
};

const Editor = ({ channel, onClose }: { channel: Channel; onClose: () => void }) => {
  const workspace = useWorkspaceId();
  const roles = useQuery(assetRolesQuery(workspace));
  const config = useQuery(channelAssetsQuery(workspace, channel.code));
  const save = useSaveChannelAssets(workspace, channel.code);
  const [draft, setDraft] = useState<ConfigDraft | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const current = draft ?? (config.data ? toDraft(config.data) : null);

  const change = (next: Partial<ConfigDraft>) => {
    if (current === null) return;
    setProblem(null);
    setDraft({ ...current, ...next });
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (current === null) return;
    const parsed = parseDraft(current);
    if (!parsed.ok) return setProblem(parsed.problem);
    save.mutate(parsed.config, { onSuccess: onClose });
  };

  if (current === null) {
    return (
      <DialogBody>
        {config.error ? (
          <p className={dialogStyles.error} role="alert">
            {errorMessage(config.error)}
          </p>
        ) : (
          t('common.loading')
        )}
      </DialogBody>
    );
  }

  return (
    <DialogForm onSubmit={submit}>
      <DialogBody>
        <Fieldset>
          <FieldsetLegend>{t('channels.imageRenditions')}</FieldsetLegend>
          <div className={styles.links}>
            {current.renditions.length === 0 && (
              <span className={styles.muted}>{t('channels.noRenditionsTheChannelReceives')}</span>
            )}
            {current.renditions.map(row => {
              const edit = (patch: Partial<typeof row>) =>
                change({
                  renditions: current.renditions.map(r =>
                    r.key === row.key ? { ...r, ...patch } : r
                  )
                });
              return (
                <div key={row.key} className={styles.rendition}>
                  <Input
                    aria-label={t('channels.renditionCode')}
                    value={row.code}
                    onChange={event => edit({ code: event.target.value })}
                  />
                  <ChoiceSelect
                    label={t('common.format')}
                    className={styles.grow}
                    value={row.format}
                    items={RENDITION_FORMATS.map(format => ({
                      value: format,
                      label: FORMAT_LABELS[format]
                    }))}
                    onChange={format => edit({ format: format as typeof row.format })}
                  />
                  <Input
                    aria-label={t('channels.maximumWidthInPixels')}
                    inputMode="numeric"
                    value={row.max_width}
                    onChange={event => edit({ max_width: event.target.value })}
                  />
                  <span>×</span>
                  <Input
                    aria-label={t('channels.maximumHeightInPixels')}
                    inputMode="numeric"
                    value={row.max_height}
                    onChange={event => edit({ max_height: event.target.value })}
                  />
                  <ChoiceSelect
                    label={t('channels.fit')}
                    className={styles.grow}
                    value={row.fit}
                    items={RENDITION_FITS.map(fit => ({ value: fit, label: FIT_LABELS[fit] }))}
                    onChange={fit => edit({ fit: fit as typeof row.fit })}
                  />
                  <Input
                    aria-label={t('common.quality')}
                    inputMode="numeric"
                    value={row.quality}
                    onChange={event => edit({ quality: event.target.value })}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    tone="neutral"
                    size="sm"
                    onClick={() =>
                      change({ renditions: current.renditions.filter(r => r.key !== row.key) })
                    }
                  >
                    {t('common.remove')}
                  </Button>
                </div>
              );
            })}
            <label className={styles.inline}>
              <input
                type="checkbox"
                checked={current.public_images}
                onChange={event => change({ public_images: event.target.checked })}
              />
              {t('channels.publicImageLinks')}
            </label>
            <span className={styles.muted}>{t('channels.publicImageLinksHint')}</span>
            <div>
              <Button
                type="button"
                variant="ghost"
                tone="neutral"
                size="sm"
                onClick={() =>
                  change({
                    renditions: [
                      ...current.renditions,
                      newRendition(current.renditions.map(r => r.code))
                    ]
                  })
                }
              >
                {t('channels.addRendition')}
              </Button>
            </div>
          </div>
        </Fieldset>
        <Fieldset>
          <FieldsetLegend>{t('channels.videoAndDocuments')}</FieldsetLegend>
          <div className={styles.checks}>
            {(['video', 'document'] as const).map(kind => (
              <div key={kind} className={styles.inline}>
                {MODE_KINDS[kind]}
                <ChoiceSelect
                  label={MODE_KINDS[kind]}
                  className={styles.grow}
                  value={current[kind]}
                  items={DELIVERY_MODES.map(mode => ({ value: mode, label: MODE_LABELS[mode] }))}
                  onChange={mode => change({ [kind]: mode })}
                />
              </div>
            ))}
          </div>
        </Fieldset>
        <Fieldset>
          <FieldsetLegend>{t('common.rules')}</FieldsetLegend>
          <div className={styles.links}>
            {current.rules.length === 0 && (
              <span className={styles.muted}>{t('channels.noRulesOnTheAssets')}</span>
            )}
            {current.rules.map(row => {
              const edit = (patch: Partial<typeof row>) =>
                change({
                  rules: current.rules.map(r => (r.id === row.id ? { ...r, ...patch } : r))
                });
              const counted = row.type === 'min_count' || row.type === 'max_count';
              return (
                <div key={row.id} className={styles.link}>
                  <ChoiceSelect
                    label={t('channels.rule')}
                    className={styles.grow}
                    value={row.type}
                    items={ASSET_RULE_TYPES.map(type => ({
                      value: type,
                      label: RULE_TYPE_LABELS[type]
                    }))}
                    onChange={type => edit({ type: type as typeof row.type })}
                  />
                  {counted && (
                    <Input
                      aria-label={t('channels.numberOfAssets')}
                      inputMode="numeric"
                      value={row.count}
                      onChange={event => edit({ count: event.target.value })}
                    />
                  )}
                  <ChoiceSelect
                    label={t('common.role')}
                    className={styles.grow}
                    value={row.role ?? ''}
                    items={[
                      { value: '', label: t('channels.inAnyRole') },
                      ...(roles.data ?? []).map(role => ({
                        value: role.code,
                        label: t('channels.in', { role: role.label })
                      }))
                    ]}
                    onChange={role => edit({ role: role === '' ? null : role })}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    tone="neutral"
                    size="sm"
                    onClick={() => change({ rules: current.rules.filter(r => r.id !== row.id) })}
                  >
                    {t('common.remove')}
                  </Button>
                </div>
              );
            })}
            <div>
              <Button
                type="button"
                variant="ghost"
                tone="neutral"
                size="sm"
                onClick={() => change({ rules: [...current.rules, newRule()] })}
              >
                {t('channels.addRule')}
              </Button>
            </div>
            <span className={styles.muted}>
              {t('channels.valueRulesElsewhere')}{' '}
              <Link to="/$workspace/rules" params={{ workspace }}>
                {t('channels.valueRulesShow')}
              </Link>
            </span>
          </div>
        </Fieldset>
        {(problem ?? save.error) !== null && (
          <p className={dialogStyles.error} role="alert">
            {problem ?? errorMessage(save.error)}
          </p>
        )}
      </DialogBody>
      <DialogActions>
        <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
        <DialogConfirm type="submit" disabled={save.isPending}>
          {t('common.save')}
        </DialogConfirm>
      </DialogActions>
    </DialogForm>
  );
};

/** What a channel takes of assets: renditions of images, how video and documents go, and rules. */
export const ChannelAssetsDialog = ({
  channel,
  onClose
}: {
  channel: Channel;
  onClose: () => void;
}) => (
  <Dialog open onOpenChange={open => !open && onClose()}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{t('channels.assetsFor', { channel: channel.label })}</DialogTitle>
        <DialogDescription>{t('channels.renditionsAreGeneratedInThe')}</DialogDescription>
      </DialogHeader>
      <Editor channel={channel} onClose={onClose} />
    </DialogContent>
  </Dialog>
);
