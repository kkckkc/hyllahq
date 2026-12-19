import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';

const issueSchema = z.object({
  attribute_id: z.string(),
  locale: z.string().nullable().describe('Null when the attribute is not localizable'),
  catalog: z.string().nullable().describe('The catalog of a stored value that breaks a rule'),
  channel: z.string().nullable().describe('The channel that requires the value'),
  code: z.enum(['required', 'invalid']),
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
          'Values a channel requires that are missing, and stored values that break a rule: warnings, and values saved before a rule was tightened'
      })
      .input(z.object({ workspace: z.string(), id: z.string() }))
      .output(z.object({ issues: z.array(issueSchema) }))
  }
};
