import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';

const workspaceParam = z.object({ workspace: z.string() });

const idList = z
  .array(z.string().min(1))
  .max(500)
  .refine(ids => new Set(ids).size === ids.length, 'List each one once');

/**
 * Who must propose changes instead of saving them. A user named, or holding a role named, saves
 * nothing directly. Values of attributes in the groups named must be proposed by everyone.
 */
export const changePolicySchema = z.object({
  role_ids: idList.describe('Users with one of these roles must propose'),
  user_ids: idList.describe('These users must propose'),
  attribute_group_ids: idList.describe(
    'Changes to values of attributes in these groups must be proposed by everyone'
  )
});
export type ChangePolicy = z.infer<typeof changePolicySchema>;

export const changePolicyContract = {
  changePolicy: {
    get: oc
      .meta(access({ capability: 'members.manage' }))
      .route({ method: 'GET', path: '/workspaces/{workspace}/change-policy' })
      .input(workspaceParam)
      .output(changePolicySchema),
    set: oc
      .meta(access({ capability: 'members.manage' }))
      .route({
        method: 'PUT',
        path: '/workspaces/{workspace}/change-policy',
        description:
          'Replaces who must propose changes. Direct writes by them are refused with 403 and they ' +
          'propose through change requests instead. Refused when nobody would be left to approve.'
      })
      .input(workspaceParam.extend(changePolicySchema.shape))
      .output(changePolicySchema)
  }
};
