import type { Catalog } from '@hyllahq/api-types/catalogsContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { Locale } from '@hyllahq/api-types/localesContract';
import { t } from '../i18n/i18n';
import { channelMarketOf, ChannelMarketFields, useChannelMarketDraft } from './ChannelMarketFields';
import { ChannelSettingsDialog } from './ChannelSettingsDialog';
import { useSaveChannel } from './useSaveChannel';

/** The languages and currencies of a channel. */
export const ChannelMarketDialog = ({
  channel,
  catalog,
  locales,
  onClose
}: {
  channel: Channel;
  catalog: Catalog | undefined;
  locales: Locale[];
  onClose: () => void;
}) => {
  const [draft, setDraft] = useChannelMarketDraft(channel);
  const save = useSaveChannel(channel.code, onClose);
  const { settings, problem } = channelMarketOf(draft, catalog);
  return (
    <ChannelSettingsDialog
      title={t('channels.market')}
      description={t('channels.marketText')}
      problem={problem}
      error={save.error}
      disabled={save.isPending}
      onSubmit={() => save.mutate(settings)}
      onClose={onClose}
    >
      <ChannelMarketFields draft={draft} catalog={catalog} locales={locales} onChange={setDraft} />
    </ChannelSettingsDialog>
  );
};
