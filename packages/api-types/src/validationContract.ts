import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';

const issueSchema = z.object({
  attribute_id: z.string().describe('For check, the first attribute that is not as required'),
  locale: z.string().nullable().describe('Null when the attribute is not localizable'),
  catalog: z.string().nullable().describe('The catalog of a stored value that breaks a rule'),
  channel: z
    .string()
    .nullable()
    .describe('The channel that requires the value, or that a check is for'),
  code: z.enum(['required', 'invalid', 'check']),
  message: z.string()
});

/** Anyone who can view the entity can check it. */
export const validationContract = {
  validation: {
    check: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/validation',
        description:
          'Values a channel requires that are missing, and stored values that break a rule: warnings, and values saved before a rule was tightened. Also the checks the record fails for the channels it is sent to itself, rather than its variants'
      })
      .input(z.object({ workspace: z.string(), id: z.string() }))
      .output(z.object({ issues: z.array(issueSchema) }))
  }
};
