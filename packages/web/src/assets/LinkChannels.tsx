import { t } from '../i18n/i18n';
import type { EntityAsset } from '@hyllahq/api-types/assetLinksContract';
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
import { useToast } from '@hyllahq/components/Toast';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { channelsQuery } from '../channels/channelQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { useSetLinkChannels } from './channelAssetQueries';
import styles from './ChannelPreview.module.css';

/** Which channels a link goes to; it goes to all of them until it is limited. */
export const channelsText = (
  item: Pick<EntityAsset, 'channels'>,
  labelOf: (code: string) => string
) => (item.channels.length === 0 ? t('common.allChannels') : item.channels.map(labelOf).join(', '));

export const ChannelsDialog = ({
  item,
  entityId,
  onClose
}: {
  item: EntityAsset;
  entityId: string;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const toasts = useToast();
  const channels = useQuery(channelsQuery(workspace));
  const set = useSetLinkChannels(workspace, entityId);
  const [selected, setSelected] = useState(item.channels);

  const save = () =>
    set.mutate(
      { link: item.id, channels: selected },
      {
        onSuccess: onClose,
        onError: error =>
          toasts.add({ title: t('assets.couldNotSave'), description: errorMessage(error) })
      }
    );

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('assets.channelsFor', { name: item.asset.name })}</DialogTitle>
          <DialogDescription>{t('assets.chooseTheChannelsThatReceive')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {(channels.data ?? []).map(channel => (
            <label key={channel.code} className={styles.label}>
              <input
                type="checkbox"
                checked={selected.includes(channel.code)}
                onChange={event =>
                  setSelected(
                    event.target.checked
                      ? [...selected, channel.code]
                      : selected.filter(code => code !== channel.code)
                  )
                }
              />
              {channel.label}
            </label>
          ))}
        </DialogBody>
        <DialogActions>
          <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="button" disabled={set.isPending} onClick={save}>
            {t('common.save')}
          </Button>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
};
