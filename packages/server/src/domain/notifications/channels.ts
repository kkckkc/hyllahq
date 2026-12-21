import {
  EMAIL_CHANNEL,
  EMAIL_DIGEST_CHANNEL,
  IN_APP_CHANNEL
} from '@hyllahq/api-types/notificationsContract';
import { listInstalledPlugins } from '../../plugins/serverPlugin';
import type { PluginNotificationChannel } from '../../plugins/notificationChannels';

/*
 * Where a notification can be delivered besides the inbox: by email when the server can send it,
 * and by the channels of installed plugins. The server and the job server read the same settings.
 */
let emailAvailable = false;

export const setEmailAvailable = (available: boolean) => {
  emailAvailable = available;
};

export type ExternalChannel = {
  code: string;
  label: string;
  /** Unset for email and the email digest, which the server sends itself */
  plugin?: { code: string; channel: PluginNotificationChannel };
};

export const externalChannels = (): ExternalChannel[] => [
  ...(emailAvailable
    ? [
        { code: EMAIL_CHANNEL, label: 'Email' },
        { code: EMAIL_DIGEST_CHANNEL, label: 'Daily digest' }
      ]
    : []),
  ...listInstalledPlugins().flatMap(plugin =>
    (plugin.notificationChannels ?? []).map(channel => ({
      code: `${plugin.code}.${channel.code}`,
      label: channel.label,
      plugin: { code: plugin.code, channel }
    }))
  )
];

/** Every channel a user can choose, the inbox first. */
export const availableChannels = () => [
  { code: IN_APP_CHANNEL, label: 'In app' },
  ...externalChannels().map(({ code, label }) => ({ code, label }))
];
