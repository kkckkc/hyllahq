import { oc } from '@orpc/contract';
import { access } from './accessMeta';
import { z } from 'zod';

const cellSchema = z.object({
  channel: z.string(),
  locale: z.string().describe("'' when the channel has no enabled locale"),
  required: z.number().int(),
  filled: z.number().int(),
  score: z.number().int().describe('Whole percentage, 100 when nothing is required'),
  missing: z
    .array(z.string())
    .describe(
      'Ids of the required attributes without a value, `asset_alt:` followed by the id of an ' +
        'image link that lacks alt text in the locale, and `asset_rule:` followed by the id of a ' +
        'rule of the channel on assets that is not met'
    )
});

const overviewCellSchema = z.object({
  channel: z.string(),
  locale: z.string(),
  entities: z.number().int(),
  complete: z.number().int().describe('Entities with a score of 100'),
  required: z.number().int(),
  filled: z.number().int(),
  score: z.number().int()
});

/** Anyone who can view an entity can see how complete it is. */
export const completenessContract = {
  completeness: {
    get: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/completeness',
        description:
          'How complete an entity is for each channel and locale, and which required attributes are missing. Only values on the entity or inherited from its variant parents count, not locale fallbacks'
      })
      .input(z.object({ workspace: z.string(), id: z.string() }))
      .output(z.object({ cells: z.array(cellSchema) })),
    forTree: oc
      .meta(access({ capability: 'data.view', entity: ['id'] }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/entities/{id}/tree/completeness',
        description:
          'How complete each visible record of the variant tree is for each channel and locale, without the missing attributes'
      })
      .input(z.object({ workspace: z.string(), id: z.string() }))
      .output(
        z.object({
          items: z.array(
            z.object({
              id: z.string(),
              cells: z.array(cellSchema.omit({ missing: true }))
            })
          )
        })
      ),
    overview: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/completeness',
        description: 'Completeness by channel and locale, optionally for one entity type or family'
      })
      .input(
        z.object({
          workspace: z.string(),
          entity_type_id: z.string().optional(),
          family_id: z.string().optional()
        })
      )
      .output(z.object({ cells: z.array(overviewCellSchema) })),
    byFamily: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/completeness/families',
        description:
          'Completeness by family, channel and locale, optionally for one entity type. Families without scored records are left out'
      })
      .input(
        z.object({
          workspace: z.string(),
          entity_type_id: z.string().optional()
        })
      )
      .output(
        z.object({
          cells: z.array(
            overviewCellSchema.extend({
              entity_type_id: z.string(),
              family_id: z.string()
            })
          )
        })
      ),
    byCategory: oc
      .meta(access({ capability: 'data.view' }))
      .route({
        method: 'GET',
        path: '/workspaces/{workspace}/completeness/categories',
        description:
          'Completeness by category, channel and locale, optionally for one entity type. A record counts in each category it is placed in and in every category above those, so a category covers its whole subtree. Categories without scored records are left out'
      })
      .input(
        z.object({
          workspace: z.string(),
          entity_type_id: z.string().optional()
        })
      )
      .output(
        z.object({
          cells: z.array(
            overviewCellSchema.extend({
              entity_type_id: z.string(),
              category_id: z.string()
            })
          )
        })
      )
  }
};
