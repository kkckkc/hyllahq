import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';
import { listingStatusSchema, signalKindSchema } from './signalsContract';

/**
 * When a signal counts as a problem: a number on the worse side of the threshold (worse is lower,
 * but higher for search rank and return rate), or a listing status among those named.
 */
export const signalAlertConditionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('threshold'),
    value: z.number().describe('Crossed when the signal is worse than this')
  }),
  z.object({
    type: z.literal('statuses'),
    statuses: z.array(listingStatusSchema).min(1).max(4)
  })
]);
export type SignalAlertCondition = z.infer<typeof signalAlertConditionSchema>;

/** Whether the condition fits the kind: statuses for listing_status and a threshold for the rest. */
export const conditionFitsKind = (
  kind: z.infer<typeof signalKindSchema>,
  condition: SignalAlertCondition
) => (kind === 'listing_status') === (condition.type === 'statuses');

const ruleSettings = {
  kind: signalKindSchema,
  locale: z
    .string()
    .max(35)
    .nullable()
    .describe('The market the rule is about; null for every market and the whole channel'),
  condition: signalAlertConditionSchema,
  user_ids: z.array(z.string()).min(1).max(100).describe('Those who are told'),
  enabled: z.boolean()
};

export const signalAlertRuleInputSchema = z
  .object(ruleSettings)
  .refine(rule => conditionFitsKind(rule.kind, rule.condition), {
    message: 'Use statuses for listing_status and a threshold for the other kinds'
  });
export type SignalAlertRuleInput = z.infer<typeof signalAlertRuleInputSchema>;

export const signalAlertRuleSchema = z.object({
  id: z.string(),
  channel: z.string(),
  ...ruleSettings,
  created_at: z.string()
});
export type SignalAlertRule = z.infer<typeof signalAlertRuleSchema>;

export const signalAlertRecipientSchema = z.object({
  id: z.string(),
  display_name: z.string(),
  email: z.string().nullable()
});
export type SignalAlertRecipient = z.infer<typeof signalAlertRecipientSchema>;

const channelParams = z.object({ workspace: z.string(), channel: z.string() });
const ruleParams = channelParams.extend({ id: z.string() });
const path = '/workspaces/{workspace}/channels/{channel}/signal-alerts';

/**
 * Tells chosen users when a record does worse in a channel. A record is told about once when it
 * crosses into the problem, and again only after it has recovered and crossed again.
 */
export const signalAlertsContract = {
  signalAlerts: {
    list: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({ method: 'GET', path })
      .input(channelParams)
      .output(z.array(signalAlertRuleSchema)),
    recipients: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'GET',
        path: `${path}/recipients`,
        description: 'The people of the workspace who can be told'
      })
      .input(channelParams)
      .output(z.array(signalAlertRecipientSchema)),
    create: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path,
        description:
          'Records already in the problem are told about when the next signals are reported'
      })
      .input(channelParams.extend({ rule: signalAlertRuleInputSchema }))
      .output(signalAlertRuleSchema),
    update: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({ method: 'PUT', path: `${path}/{id}` })
      .input(ruleParams.extend({ rule: signalAlertRuleInputSchema }))
      .output(signalAlertRuleSchema),
    delete: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({ method: 'DELETE', path: `${path}/{id}` })
      .input(ruleParams)
      .output(z.object({ success: z.literal(true) }))
  }
};
