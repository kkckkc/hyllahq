import type { Channel } from '@hyllahq/api-types/channelsContract';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useState } from 'react';
import { t } from '../i18n/i18n';
import { ChannelSettingsDialog } from './ChannelSettingsDialog';
import { useSaveChannel } from './useSaveChannel';

export const ChannelNameDialog = ({
  channel,
  onClose
}: {
  channel: Channel;
  onClose: () => void;
}) => {
  const [label, setLabel] = useState(channel.label);
  const save = useSaveChannel(channel.code, onClose);
  return (
    <ChannelSettingsDialog
      title={t('channels.rename')}
      description={t('channels.renameText')}
      error={save.error}
      disabled={save.isPending || label.trim() === ''}
      onSubmit={() => save.mutate({ label })}
      onClose={onClose}
    >
      <Field>
        <FieldLabel>{t('common.name')}</FieldLabel>
        <Input required value={label} onChange={event => setLabel(event.target.value)} />
      </Field>
    </ChannelSettingsDialog>
  );
};
