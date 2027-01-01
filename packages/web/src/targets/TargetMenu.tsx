import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { DeliveryTarget } from '@hyllahq/api-types/deliveriesContract';
import { Button } from '@hyllahq/components/Button';
import { MoreIcon, TrashIcon } from '@hyllahq/components/icons';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@hyllahq/components/Menu';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { useDeliveryMutations } from '../channels/deliveryQueries';
import { DeliverReleaseDialog } from '../channels/ReleaseDialogs';
import { t } from '../i18n/i18n';
import { MenuText } from '../lib/MenuText';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { DeleteTargetDialog } from './DeleteTargetDialog';
import styles from './Targets.module.css';
import { targetDeliveries } from './targetActions';
import { isPaused } from './targetText';

/** What can be done with a target in a list, without opening it. */
export const TargetMenu = ({
  channel,
  target,
  withLinks = false
}: {
  channel: Channel;
  target: DeliveryTarget;
  /** Whether it leads to the target and its channel, from a list of several channels */
  withLinks?: boolean;
}) => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const canReadReleases = useCan('data.view');
  const [open, setOpen] = useState<'delete' | 'release' | null>(null);
  const { run, toggle } = useDeliveryMutations(workspace, channel.code);
  const { live, files, release, toggle: toggling } = targetDeliveries(channel, target);
  const paused = isPaused(target);
  const { id, missing_sources } = target;
  const isLacking = missing_sources.length > 0;
  const lacks = t('targets.requiredMissing', { count: missing_sources.length });
  // What is done next clears what went wrong before
  const act = (action: () => void) => () => {
    run.reset();
    toggle.reset();
    action();
  };
  const failure = run.error ?? toggle.error;
  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button
              variant="ghost"
              tone="neutral"
              size="sm"
              aria-label={t('targets.moreActions', { target: target.name })}
            />
          }
        >
          <MoreIcon />
        </MenuTrigger>
        <MenuContent align="end">
          {live.available && (
            <MenuItem
              disabled={!live.ready || run.isPending}
              onClick={act(() => run.mutate({ id }))}
            >
              <MenuText
                text={t('channels.deliverNow')}
                hint={
                  isLacking
                    ? lacks
                    : t(
                        target.send === 'changes'
                          ? 'targets.deliverChangesHint'
                          : 'targets.deliverNowHint'
                      )
                }
              />
            </MenuItem>
          )}
          {target.send === 'changes' && (
            <MenuItem
              disabled={!live.ready || run.isPending}
              onClick={act(() => run.mutate({ id, everything: true }))}
            >
              <MenuText text={t('targets.sendAll')} hint={t('targets.sendAllHint')} />
            </MenuItem>
          )}
          {files.available && (
            <MenuItem
              disabled={!files.ready || run.isPending}
              onClick={act(() => run.mutate({ id, uploadAssets: true }))}
            >
              <MenuText text={t('targets.uploadAll')} hint={t('targets.uploadAllHint')} />
            </MenuItem>
          )}
          {canReadReleases && release.available && (
            <MenuItem disabled={!release.ready} onClick={act(() => setOpen('release'))}>
              <MenuText
                text={t('channels.deliverRelease')}
                hint={t('targets.deliverReleaseHint')}
              />
            </MenuItem>
          )}
          <MenuItem
            disabled={toggle.isPending || !toggling.ready}
            onClick={act(() => toggle.mutate({ id, enabled: paused }))}
          >
            {toggling.ready ? (
              t(paused ? 'recurring.resume' : 'recurring.pause')
            ) : (
              <MenuText text={t('recurring.resume')} hint={lacks} />
            )}
          </MenuItem>
          {isLacking && (
            <MenuItem
              render={
                <Link
                  to="/$workspace/channels/$channel/targets/$id"
                  params={{ workspace, channel: channel.code, id }}
                  hash="target-file"
                />
              }
            >
              {t('targets.showLayout')}
            </MenuItem>
          )}
          <MenuItem
            onClick={() =>
              void navigate({
                to: '/$workspace/channels/$channel/targets/new',
                params: { workspace, channel: channel.code },
                search: { copy: id }
              })
            }
          >
            <MenuText text={t('common.copy')} hint={t('targets.copyHint')} />
          </MenuItem>
          {withLinks && (
            <>
              <MenuItem
                render={
                  <Link
                    to="/$workspace/channels/$channel/targets/$id"
                    params={{ workspace, channel: channel.code, id }}
                  />
                }
              >
                {t('targets.open')}
              </MenuItem>
              <MenuItem
                render={
                  <Link
                    to="/$workspace/channels/$channel"
                    params={{ workspace, channel: channel.code }}
                    search={{ tab: 'targets' }}
                  />
                }
              >
                {t('catalogs.openChannel')}
              </MenuItem>
            </>
          )}
          <MenuSeparator />
          <MenuItem tone="danger" icon={<TrashIcon />} onClick={act(() => setOpen('delete'))}>
            {t('common.delete')}
          </MenuItem>
        </MenuContent>
      </Menu>
      {failure && (
        <p className={styles.error} role="alert">
          {errorMessage(failure)}
        </p>
      )}
      {open === 'release' && <DeliverReleaseDialog target={target} onClose={() => setOpen(null)} />}
      {open === 'delete' && <DeleteTargetDialog target={target} onClose={() => setOpen(null)} />}
    </>
  );
};
