import { BUILT_IN_AI_PROVIDER } from '@hyllahq/api-types/aiContract';
import { CONTENT_KINDS, type Channel } from '@hyllahq/api-types/channelsContract';
import { useQuery } from '@tanstack/react-query';
import { channelsQuery } from '../channels/channelQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { aiStatusQuery } from './aiQueries';

export const hasContentGeneration = (channel: Channel) =>
  CONTENT_KINDS.some(kind => channel.content_generation?.[kind] != null);

/** Whether AI is available and a channel has content for it to write. */
export const useCanGenerateContent = () => {
  const workspace = useWorkspaceId();
  const providers = useQuery(aiStatusQuery(workspace)).data?.providers ?? [];
  const channels = useQuery(channelsQuery(workspace)).data ?? [];
  return (
    providers.some(provider => provider.code === BUILT_IN_AI_PROVIDER) &&
    channels.some(hasContentGeneration)
  );
};
