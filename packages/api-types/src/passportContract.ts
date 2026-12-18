import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';

export const passportSettingsSchema = z.object({
  channel: z.string(),
  enabled: z
    .boolean()
    .describe(
      'Whether the channel publishes a digital product passport. The attributes of the passport are those the channel maps; what each record still lacks is shown as its readiness for the channel'
    ),
  public: z
    .boolean()
    .describe(
      'Whether the passport of each record, as a page and as data, can be opened without signing in, at /api/public/passport/{workspace}/{channel}/{record} (data) and the same address followed by /page (a page)'
    )
});

export type PassportSettings = z.infer<typeof passportSettingsSchema>;

const channelParams = z.object({ workspace: z.string(), channel: z.string() });

export const passportContract = {
  passport: {
    get: oc
      .meta(access({ capability: 'workspace.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/channels/{channel}/passport',
        description: 'The digital product passport settings of the channel'
      })
      .input(channelParams)
      .output(passportSettingsSchema),
    put: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/channels/{channel}/passport',
        description:
          'Replaces the passport settings. Turning a passport off also takes its public pages down'
      })
      .input(channelParams.extend(passportSettingsSchema.omit({ channel: true }).shape))
      .output(passportSettingsSchema)
  }
};
