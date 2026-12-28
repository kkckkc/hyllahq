import type { PublicationOptions } from '@hyllahq/api-types/releasesContract';
import type { WorkspaceRelease } from '@hyllahq/api-types/workspaceReleasesContract';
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
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import styles from '../channels/ChannelsPage.module.css';
import { releaseProblem } from '../channels/deliveryFollows';
import { ReleaseCriteriaPanel } from '../channels/ReleaseCriteria';
import { t } from '../i18n/i18n';
import { useChannelTargets } from '../liveDeliveries/liveDeliveryQueries';
import { optionsComplete, ReleaseOptionsFields } from './ReleaseOptionsFields';
import { useCreateRelease } from './releaseQueries';
import { releaseTitle } from './releaseText';

/** Makes a release with the products, targets and settings of another; its time is chosen anew. */
export const CopyReleaseDialog = ({
  release,
  onCreated,
  onClose
}: {
  release: WorkspaceRelease & { options: PublicationOptions };
  onCreated: (release: WorkspaceRelease) => void;
  onClose: () => void;
}) => {
  const [name, setName] = useState(release.name);
  const [draft, setDraft] = useState<PublicationOptions>({
    ...release.options,
    timing:
      release.options.timing.mode === 'scheduled'
        ? { mode: 'scheduled', at: '' }
        : release.options.timing
  });
  const available = useChannelTargets();
  const usable = new Set(
    available.channels
      .flatMap(({ targets }) => targets)
      .filter(target => target.enabled && releaseProblem(target) === null)
      .map(target => target.id)
  );
  const options = { ...draft, targets: draft.targets.filter(id => usable.has(id)) };
  const create = useCreateRelease();
  const incomplete = name.trim() === '' || !optionsComplete(options);
  return (
    <Dialog open onOpenChange={open => !open && !create.isPending && onClose()}>
      <DialogContent className={styles.wide}>
        <DialogHeader>
          <DialogTitle>{t('releases.copyTitle', { release: releaseTitle(release) })}</DialogTitle>
          <DialogDescription>{t('releases.copyText')}</DialogDescription>
        </DialogHeader>
        <DialogForm
          onSubmit={event => {
            event.preventDefault();
            if (!incomplete) {
              create.mutate({ name, options, copy_of: release.id }, { onSuccess: onCreated });
            }
          }}
        >
          <DialogBody>
            {create.error && <p role="alert">{errorMessage(create.error)}</p>}
            <Field>
              <FieldLabel>{t('common.name')}</FieldLabel>
              <Input
                required
                maxLength={100}
                value={name}
                onChange={event => setName(event.target.value)}
              />
            </Field>
            <ReleaseCriteriaPanel release={{ id: release.id, version: String(release.revision) }} />
            <ReleaseOptionsFields available={available} options={options} onChange={setDraft} />
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose} disabled={create.isPending}>
              {t('common.cancel')}
            </DialogCancel>
            <DialogConfirm type="submit" disabled={incomplete || create.isPending}>
              {t('common.create')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
