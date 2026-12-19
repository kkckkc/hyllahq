import { oc } from '@orpc/contract';
import { z } from 'zod';
import { access } from './accessMeta';

const workspaceParam = z.object({ workspace: z.string() });

const activatedAttributeSchema = z.object({
  feature_code: z.string().describe('The ETIM feature, such as EF000001'),
  part: z
    .enum(['value', 'from', 'to'])
    .describe('A range feature holds two attributes, its lower and upper end'),
  id: z.string(),
  code: z.string(),
  created: z.boolean().describe('False when the attribute existed')
});

const activationSchema = z.object({
  class_code: z.string(),
  group_id: z.string(),
  family_id: z.string(),
  attributes: z.array(activatedAttributeSchema)
});
export type EtimActivation = z.infer<typeof activationSchema>;

export const etimContract = {
  etim: {
    activateClass: oc
      .meta(access({ capability: 'schema.edit' }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/etim/trees/{tree}/classes/{class_code}/activate',
        description:
          'Makes the features of an ETIM class usable: an attribute for each feature, a group that holds them and a family of the entity type that includes the group. Safe to repeat, which also adds what a newer release added.'
      })
      .input(
        workspaceParam.extend({
          tree: z.string(),
          class_code: z.string().regex(/^EC\d{6}$/),
          entity_type_id: z.string()
        })
      )
      .output(activationSchema),
    applyToRecord: oc
      .meta(access({ capability: 'data.edit', entity: ['id'] }))
      .route({
        method: 'POST',
        path: '/workspaces/{workspace}/entities/{id}/etim',
        description:
          "Gives a record the family of the ETIM class it is classified in, so that the class's features are shown on it. The class must have been activated (409 otherwise)."
      })
      .input(workspaceParam.extend({ id: z.string() }))
      .output(
        z.object({
          class_code: z.string(),
          family_id: z.string(),
          changed: z.boolean().describe('False when the record already had the family')
        })
      )
  }
};
