import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import {
  registrationSchema,
  registrationStatusSchema,
  registrySettingsInput,
  registrySettingsSchema
} from './passportRegistry';

const channelParams = z.object({ workspace: z.string(), channel: z.string() });
const PATH = '/workspaces/{workspace}/channels/{channel}/passport/registry';

/** The most serial items that are registered by naming them. */
export const MAX_REGISTER_ITEMS = 500;

export const passportRegistryContract = {
  passportRegistry: {
    get: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'GET',
        path: PATH,
        description:
          'How the channel registers battery passports in the EU registry, or null when it does not. Private keys are never shown'
      })
      .input(channelParams)
      .output(registrySettingsSchema.nullable()),
    put: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'PUT',
        path: PATH,
        description:
          'Changes how the channel registers battery passports. A key pair is made the first time. Another environment or client id needs a new connection test, and is refused (409) while registrations are under way. `auto` registers the batteries that are added from then on'
      })
      .input(channelParams.extend(registrySettingsInput.shape))
      .output(registrySettingsSchema),
    createKey: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: `${PATH}/key`,
        successStatus: 201,
        description:
          'Makes a new key pair, to replace the one in use before its credential expires. Add its public key to the service account in the portal of the registry; it takes over when a connection test succeeds'
      })
      .input(channelParams)
      .output(registrySettingsSchema),
    test: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: `${PATH}/test`,
        description:
          'Signs in to the registry with the new key when there is one, else with the one in use. Success puts the key in use and continues what was waiting'
      })
      .input(channelParams)
      .output(z.object({ ok: z.boolean(), message: z.string().nullable() }))
  },
  passportRegistrations: {
    list: oc
      .meta(access({ capability: 'data.view', entity: ['record'] }))
      .route({
        method: 'GET',
        path: `${PATH}/registrations`,
        description:
          'Pages through the registrations of the channel in its environment, of the records the caller can see. A page can have fewer than `limit` while there are more'
      })
      .input(
        channelParams.extend({
          record: z.string().optional(),
          status: registrationStatusSchema.optional(),
          after: z.string().optional().describe('The `next` of the previous page'),
          limit: z.coerce.number().int().min(1).max(500).default(100)
        })
      )
      .output(
        z.object({
          registrations: z.array(registrationSchema),
          next: z.string().nullable().describe('Pass as `after` for the next page; null at the end')
        })
      ),
    register: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: `${PATH}/registrations`,
        successStatus: 202,
        description:
          'Registers passports of serial items in the EU registry, in the background: the named items of a record, every item of a record, or every item of the channel. Those registered or under way are left alone, and those that were refused or not ready are tried again. A registration cannot be undone'
      })
      .input(
        channelParams
          .extend({
            record: z.string().optional(),
            items: z.array(z.string()).min(1).max(MAX_REGISTER_ITEMS).optional()
          })
          .refine(({ record, items }) => items === undefined || record !== undefined, {
            message: 'Name the record of the items',
            path: ['record']
          })
      )
      .output(
        z.object({
          queued: z
            .number()
            .int()
            .nullable()
            .describe('How many of the named items were queued; null when they are queued later')
        })
      )
  }
};
