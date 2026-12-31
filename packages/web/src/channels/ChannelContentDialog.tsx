import type { Channel } from '@hyllahq/api-types/channelsContract';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { attributesQuery } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ChannelContentGeneration, emptyContentGeneration } from './ChannelContentGeneration';
import { ChannelSettingsDialog } from './ChannelSettingsDialog';
import { useSaveChannel } from './useSaveChannel';

/** What AI writes for a channel, and in which tone. */
export const ChannelContentDialog = ({
  channel,
  onClose
}: {
  channel: Channel;
  onClose: () => void;
}) => {
  const attributes = useQuery(attributesQuery(useWorkspaceId()));
  const [content, setContent] = useState(channel.content_generation ?? emptyContentGeneration);
  const save = useSaveChannel(channel.code, onClose);
  return (
    <ChannelSettingsDialog
      title={t('channels.aiContent')}
      description={t('channels.aiContentText')}
      error={save.error ?? attributes.error}
      disabled={save.isPending || !attributes.data}
      onSubmit={() => save.mutate({ content_generation: content })}
      onClose={onClose}
    >
      <ChannelContentGeneration
        value={content}
        attributes={attributes.data ?? []}
        onChange={setContent}
      />
    </ChannelSettingsDialog>
  );
};
