import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';
import { channelCodeSchema } from './channelsContract';
import { targetTemplateProblem } from './gs1DigitalLink';
import { modelImportReportSchema } from './modelTransferContract';
import { needsRecords, passportAudienceSchema } from './passportAccess';

export const digitalLinkSettingsSchema = z.object({
  gtin_attribute: z
    .string()
    .nullable()
    .describe(
      'The text attribute holding the GTIN; records without a valid one have no Digital Link'
    ),
  batch_attribute: z
    .string()
    .nullable()
    .describe(
      'The text attribute holding the batch or lot, added to the link when a record has one. A link then has to have the batch of the record; any batch is accepted for records without one'
    ),
  serial_attribute: z
    .string()
    .nullable()
    .describe(
      'The text attribute holding the serial number, added to the link when a record has one. A link then has to have the serial of the record; any serial is accepted for records without one'
    ),
  target_template: z
    .string()
    .max(2000)
    .nullable()
    .refine(value => value === null || targetTemplateProblem(value) === null, {
      message: 'Not an http(s) URL with known placeholders'
    })
    .describe(
      'Where a Digital Link resolves to, an http(s) URL with the placeholders {gtin}, {batch}, {serial}, {record}, {workspace} and {channel}. Null: the passport page of the record'
    )
});

export type DigitalLinkSettings = z.infer<typeof digitalLinkSettingsSchema>;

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
    ),
  digital_link: digitalLinkSettingsSchema.describe(
    'GS1 Digital Link: links are built from the GTIN and resolve at /api/public/dl/{workspace}/{channel}/01/{gtin}[/10/{batch}][/21/{serial}], which needs public passport pages. A batch or serial that the record does not hold is accepted and passed on to the target; it is not stored'
  )
});

export type PassportSettings = z.infer<typeof passportSettingsSchema>;

const channelParams = z.object({ workspace: z.string(), channel: z.string() });

export const passportGrantSchema = z.object({
  id: z.string(),
  name: z.string().describe('Who the code was given to'),
  audience: passportAudienceSchema.describe(
    'The kind of reader, which decides the restricted data the code opens'
  ),
  records: z.array(z.string()).describe('The records it is limited to; empty for all'),
  prefix: z.string().describe('The start of the code, to tell codes apart'),
  created_at: z.string(),
  expires_at: z.string(),
  last_used_at: z.string().nullable(),
  revoked_at: z.string().nullable()
});
export type PassportGrant = z.infer<typeof passportGrantSchema>;

const grantInput = channelParams.extend({
  name: z.string().trim().min(1).max(200),
  audience: passportAudienceSchema.describe(
    'repair: repairers, remanufacturers and repurposers; treatment: waste treatment operators, recyclers and training centres; dismantler: treatment facilities for end-of-life vehicles and electronic waste; purchaser: who bought the battery; purchaser_agent: who acts for the purchaser; authority: notified bodies, market surveillance authorities and the Commission'
  ),
  records: z
    .array(z.string())
    .max(1000)
    .default([])
    .describe('Limits the code to these records; required for a purchaser and who acts for one'),
  expires_at: z.iso.datetime()
});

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
  },
  passportAccess: {
    list: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/channels/{channel}/passport/access',
        description:
          'The access codes to the restricted data of the passports, newest first. The codes themselves are not shown again'
      })
      .input(channelParams)
      .output(z.array(passportGrantSchema)),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/channels/{channel}/passport/access',
        successStatus: 201,
        description:
          'Gives a reader a code to the restricted data they are entitled to. They enter it on the passport page, or send it as a bearer token to the passport data. It works while the passport is public. The code is only in this answer'
      })
      .input(
        grantInput.refine(
          ({ audience, records }) => !needsRecords(audience) || records.length > 0,
          {
            message: 'Name the records of the batteries that were bought',
            path: ['records']
          }
        )
      )
      .output(passportGrantSchema.extend({ code: z.string() })),
    revoke: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'DELETE',
        path: '/workspaces/{workspace}/channels/{channel}/passport/access/{id}',
        description: 'Stops an access code from working, at once'
      })
      .input(channelParams.extend({ id: z.string() }))
      .output(z.object({ ok: z.boolean() }))
  }
};

/** The categories of batteries that need a passport under Article 77 of Regulation (EU) 2023/1542. */
export const BATTERY_CATEGORIES = ['ev', 'lmt', 'industrial'] as const;
export type BatteryCategory = (typeof BATTERY_CATEGORIES)[number];

const batteryTemplateInput = z.object({
  workspace: z.string(),
  entity_type: z.string().min(1).describe('The code of the entity type that holds the batteries'),
  categories: z
    .array(z.enum(BATTERY_CATEGORIES))
    .min(1)
    .refine(list => new Set(list).size === list.length, 'Categories must be unique')
    .describe(
      'ev: electric vehicle, lmt: light means of transport, industrial: industrial above 2 kWh. Each gets a family with its own requirements'
    ),
  channel: z.object({
    code: channelCodeSchema,
    label: z.string().min(1).max(200),
    catalog_code: z.string().min(1).nullable().default(null),
    locale_codes: z.array(z.string().min(1)).default([])
  }),
  gtin_attribute: z
    .string()
    .nullable()
    .default(null)
    .describe('The code of the text attribute that holds the GTIN, for GS1 Digital Links'),
  include_restricted: z
    .boolean()
    .default(false)
    .describe(
      'Whether to add the data of Annex XIII, points 2 to 4, too. It is not on the public pages and is read with an access code'
    )
});

export type BatteryTemplateInput = z.infer<typeof batteryTemplateInput>;

export const passportTemplatesContract = {
  passportTemplates: {
    previewBattery: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/passport-templates/battery/preview',
        description: 'Reports what creating a battery passport channel would do. Changes nothing'
      })
      .input(batteryTemplateInput)
      .output(modelImportReportSchema),
    applyBattery: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/passport-templates/battery/apply',
        description:
          'Creates a passport channel for batteries with the public data of Annex XIII, point 1, of Regulation (EU) 2023/1542, and the restricted data of points 2 to 4 when asked for: its attributes, a family per category, their requirements and the field mappings. Its public pages are off. Changes nothing when there are problems or the outcome is no longer the one previewed'
      })
      .input(batteryTemplateInput.extend({ plan_hash: z.string().describe('From the preview') }))
      .output(modelImportReportSchema.extend({ applied: z.boolean() }))
  }
};

/** The most records one download of QR codes holds. */
export const MAX_QR_RECORDS = 5000;

const qrParams = z.object({ workspace: z.string(), channel: z.string() });

/** Files, answered outside oRPC like the asset files, with the access rules given here. */
export const passportFilesContract = {
  passportQr: {
    download: oc
      .meta(access({ capability: 'data.view', entity: ['record'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/channels/{channel}/passport/qr/{record}',
        description:
          "The QR code (SVG) of the record's GS1 Digital Link. 404 when the passport is off or the record has no valid GTIN"
      })
      .input(qrParams.extend({ record: z.string() }))
      .output(z.file()),
    downloadAll: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/channels/{channel}/passport/qr',
        description: `A ZIP of the QR codes (SVG) of the records the passport publishes that the caller can see, or of the records named in \`records\` (ids separated by commas). Records without a valid GTIN are listed in skipped.csv. At most ${MAX_QR_RECORDS} records`
      })
      .input(qrParams.extend({ records: z.string().optional() }))
      .output(z.file())
  }
};
