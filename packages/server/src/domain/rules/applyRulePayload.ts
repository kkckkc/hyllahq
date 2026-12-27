import { ruleCodeSchema } from '@hyllahq/api-types/rulesContract';
import { z } from 'zod';

/** What the job that brings records in line with a rule is given, apart from the job itself. */
export const applyRulePayloadSchema = z.object({
  code: ruleCodeSchema,
  /**
   * Whether the values of the rule are removed if it is not active when the job runs. Without it
   * a rule that was paused after the job was queued keeps them. Jobs from before rules could be
   * paused do not say, and were to remove them.
   */
  remove: z.boolean().default(true),
  /** For a nightly run: which night it is of, and the rules to run after this one, in order */
  nightly: z.object({ id: z.string(), next: z.array(ruleCodeSchema) }).optional()
});

export type NightlyRun = NonNullable<z.infer<typeof applyRulePayloadSchema>['nightly']>;
