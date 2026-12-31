import type { Channel } from '@hyllahq/api-types/channelsContract';
import { Button } from '@hyllahq/components/Button';
import { Link } from '@tanstack/react-router';
import { t } from '../i18n/i18n';
import { Note } from '../lib/Note';
import { readStored, useStored } from '../lib/stored';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const isHidden = (key: string) => readStored(key) === true;

/**
 * Tells that some targets of a channel get live data while others wait for releases. Someone who
 * means it so can turn it off, for the channel and in their own browser.
 */
export const MixedTargetsNote = ({
  channel,
  onTargets = false
}: {
  channel: Channel;
  /** Whether the targets are listed where this is shown */
  onTargets?: boolean;
}) => {
  const workspace = useWorkspaceId();
  const [hidden, setHidden] = useStored(
    `hyllahq.mixed-targets.${workspace}/${channel.code}`,
    isHidden
  );
  if (hidden) return null;
  return (
    <Note
      tone="warn"
      action={
        onTargets && (
          <Button variant="ghost" tone="neutral" size="sm" onClick={() => setHidden(true)}>
            {t('channels.mixedHide')}
          </Button>
        )
      }
    >
      <p>
        {!onTargets && (
          <>
            <strong>{channel.label}</strong>
            {': '}
          </>
        )}
        {t('channels.mixedTargets')}{' '}
        {!onTargets && (
          <Link
            to="/$workspace/channels/$channel"
            params={{ workspace, channel: channel.code }}
            search={{ tab: 'targets' }}
          >
            {t('channels.mixedReview')}
          </Link>
        )}
      </p>
    </Note>
  );
};
