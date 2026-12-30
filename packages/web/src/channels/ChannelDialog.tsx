import type { Catalog } from '@hyllahq/api-types/catalogsContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { Locale } from '@hyllahq/api-types/localesContract';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useState } from 'react';
import { t } from '../i18n/i18n';
import { CodeField, useCodeDraft } from '../lib/CodeField';
import { ChannelCatalogField } from './ChannelCatalogField';
import { channelMarketOf, ChannelMarketFields, useChannelMarketDraft } from './ChannelMarketFields';
import { ChannelSettingsDialog } from './ChannelSettingsDialog';
import styles from './ChannelsPage.module.css';
import { useCreateChannel, useSaveChannel } from './useSaveChannel';

/**
 * Creates a channel with what it cannot do without, or changes that. The rest is set on the page of
 * the channel, once it is there.
 */
export const ChannelDialog = ({
  channel,
  initialCatalog = null,
  locales,
  catalogs,
  onCreated,
  onClose
}: {
  /** Null to create a new channel */
  channel: Channel | null;
  /** The catalog a new channel starts in */
  initialCatalog?: string | null;
  locales: Locale[];
  catalogs: Catalog[];
  /** Instead of just closing, once a channel is created */
  onCreated?: (code: string) => void;
  onClose: () => void;
}) => {
  const [label, setLabel] = useState(channel?.label ?? '');
  const [catalogCode, setCatalogCode] = useState(
    (channel ? channel.catalog_code : initialCatalog) ?? ''
  );
  const [market, setMarket] = useChannelMarketDraft(channel);
  const { code, setCode, locked } = useCodeDraft(label, channel?.code);
  const catalog = catalogs.find(candidate => candidate.code === catalogCode);
  const { settings, problem } = channelMarketOf(market, catalog);
  const create = useCreateChannel(onCreated ?? onClose);
  const save = useSaveChannel(code, onClose);
  const basics = { label, catalog_code: catalogCode === '' ? null : catalogCode, ...settings };

  return (
    <ChannelSettingsDialog
      title={channel ? channel.label : t('channels.newChannel')}
      description={t('channels.aChannelIsAPlace')}
      problem={problem}
      error={save.error ?? create.error}
      disabled={save.isPending || create.isPending || label.trim() === '' || code === ''}
      confirm={channel ? t('common.save') : t('common.create')}
      onSubmit={() => (channel ? save.mutate(basics) : create.mutate({ code, ...basics }))}
      onClose={onClose}
    >
      <Field>
        <FieldLabel>{t('common.name')}</FieldLabel>
        <Input required value={label} onChange={event => setLabel(event.target.value)} />
      </Field>
      <CodeField code={code} locked={locked} onChange={setCode} />
      <ChannelCatalogField value={catalogCode} catalogs={catalogs} onChange={setCatalogCode} />
      <ChannelMarketFields
        draft={market}
        catalog={catalog}
        locales={locales}
        onChange={setMarket}
      />
      {!channel && <span className={styles.muted}>{t('channels.restLater')}</span>}
    </ChannelSettingsDialog>
  );
};
