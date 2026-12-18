import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';

export const SIGNAL_KINDS = [
  'listing_status',
  'rating',
  'review_count',
  'search_rank',
  'return_rate',
  'content_score'
] as const;
export const signalKindSchema = z.enum(SIGNAL_KINDS);
export type SignalKind = z.infer<typeof signalKindSchema>;

/**
 * Whether a higher value is the worse one: a worse search rank is a larger number, and so is a
 * worse return rate. For the other kinds a lower value is the worse.
 */
export const isHigherWorse = (kind: SignalKind) => kind === 'search_rank' || kind === 'return_rate';

export const LISTING_STATUSES = ['live', 'inactive', 'suppressed', 'missing'] as const;
export const listingStatusSchema = z.enum(LISTING_STATUSES);
export type ListingStatus = z.infer<typeof listingStatusSchema>;

const identifierSchema = z.object({ system: z.string(), id: z.string() });

const signalFields = {
  entity_id: z.string().optional(),
  identifier: identifierSchema
    .optional()
    .describe('Finds the record by an external identifier instead of entity_id'),
  locale: z.string().max(35).default('').describe("The market; '' for the whole channel"),
  date: z.iso.date().describe('The day the signal is about, as YYYY-MM-DD')
};

const signalOf = <K extends SignalKind, V extends z.ZodType>(kind: K, value: V) =>
  z.object({ ...signalFields, kind: z.literal(kind), value });

export const signalInputSchema = z
  .discriminatedUnion('kind', [
    signalOf('listing_status', listingStatusSchema),
    signalOf('rating', z.number().min(0).max(5)),
    signalOf('review_count', z.number().int().min(0)),
    signalOf('search_rank', z.number().int().min(1)),
    signalOf('return_rate', z.number().min(0).max(1).describe('The share of sales returned')),
    signalOf('content_score', z.number().min(0).max(100))
  ])
  .refine(signal => (signal.entity_id === undefined) !== (signal.identifier === undefined), {
    message: 'Give either entity_id or identifier'
  });

export const signalSchema = z.object({
  entity_id: z.string(),
  channel: z.string(),
  locale: z.string().describe("'' when it is about the whole channel"),
  date: z.string(),
  kind: signalKindSchema,
  value: z.union([z.number(), listingStatusSchema]).describe('A string for listing_status'),
  received_at: z.string()
});
export type Signal = z.infer<typeof signalSchema>;

export const SIGNAL_SUMMARY_DEFAULT_DAYS = 30;
export const SIGNAL_SUMMARY_MAX_DAYS = 365;

const signalValueSchema = z.union([z.number(), listingStatusSchema]);

/** How one kind of signal developed for a record in a channel and locale. */
export const signalSeriesSchema = z.object({
  entity_id: z.string().describe('The record or the variant the signals are about'),
  channel: z.string(),
  locale: z.string().describe("'' when it is about the whole channel"),
  kind: signalKindSchema,
  latest: z.object({ date: z.string(), value: signalValueSchema }),
  previous: z
    .object({ date: z.string(), value: signalValueSchema })
    .nullable()
    .describe('The value before the latest, when there is one in the period'),
  series: z
    .array(z.object({ date: z.string(), value: signalValueSchema }))
    .describe('Oldest date first')
});
export type SignalSeries = z.infer<typeof signalSeriesSchema>;

/**
 * How records do in channels, as reported by the channel or a connector. There is one value per
 * record, channel, locale, kind and date, and the history is kept for the retention period.
 */
export const signalsContract = {
  signals: {
    report: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/channels/{channel}/signals',
        description:
          'Stores signals the channel has about records. A signal for the same record, locale, kind and date as an earlier one replaces it, so a feed can be sent again. Signals that match no record are listed in the response and not stored'
      })
      .input(
        z.object({
          workspace: z.string(),
          channel: z.string(),
          signals: z.array(signalInputSchema).max(1000)
        })
      )
      .output(
        z.object({
          stored: z.number().int().describe('The signals that matched a record'),
          unmatched: z.array(
            z.object({
              index: z.number().int().describe('The position in the request, from 0'),
              entity_id: z.string().optional(),
              identifier: identifierSchema.optional()
            })
          )
        })
      ),
    list: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/signals',
        description:
          "The signal history of a record, newest date first. Holds the record's own signals, not those of its variants"
      })
      .input(
        z.object({
          workspace: z.string(),
          id: z.string(),
          channel: z.string().optional(),
          locale: z.string().optional().describe("'' for those about the whole channel"),
          kind: signalKindSchema.optional(),
          from: z.iso.date().optional(),
          to: z.iso.date().optional(),
          limit: z.coerce.number().int().min(1).max(1000).default(100),
          offset: z.coerce.number().int().min(0).default(0)
        })
      )
      .output(z.object({ items: z.array(signalSchema), total: z.number().int() })),
    summary: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/signals/summary',
        description:
          'The latest signal and its trend for a record and the variants below it, per channel, locale and kind'
      })
      .input(
        z.object({
          workspace: z.string(),
          id: z.string(),
          days: z.coerce
            .number()
            .int()
            .min(1)
            .max(SIGNAL_SUMMARY_MAX_DAYS)
            .default(SIGNAL_SUMMARY_DEFAULT_DAYS)
            .describe('How many days back the trend reaches')
        })
      )
      .output(z.object({ items: z.array(signalSeriesSchema) }))
  }
};
