import { entityTypeDraftsContract } from '@hyllahq/api-types/entityTypesContract';
import { createRouterClient, implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { qualityRouter } from '../quality/qualityOrpc';
import { requirementsRouter } from '../requirements/requirementsOrpc';
import { entitiesRouter } from './entitiesOrpc';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(entityTypeDraftsContract).$context<Context>().use(enforceAccess);

const router = base.router({
  entityTypeDrafts: {
    save: base.entityTypeDrafts.save.handler(({ input, context }) =>
      context.db.core.transaction(async db => {
        const clientContext = { db, event: context.event };
        const { entityTypes, identifierTypes } = createRouterClient(entitiesRouter, {
          context: clientContext
        });
        const { requirements } = createRouterClient(requirementsRouter, { context: clientContext });
        const { quality } = createRouterClient(qualityRouter, {
          context: { ...clientContext, spellChecker: '' }
        });
        const { workspace, target } = input;
        const saved = await (target.kind === 'create'
          ? entityTypes.create({ workspace, ...target.settings })
          : target.settings === undefined
            ? entityTypes.get({ workspace, id: target.id })
            : entityTypes.update({ workspace, id: target.id, ...target.settings }));
        const { id } = saved;
        const type = { workspace, id };
        const hidden = input.hidden_attribute_ids;
        // Shown before something can use them, and hidden once nothing does any more
        if (hidden !== undefined) {
          const { hidden_attribute_ids: before } = await entityTypes.get(type);
          const kept = before.filter(attributeId => hidden.includes(attributeId));
          if (kept.length < before.length) {
            await entityTypes.setHiddenAttributes({ ...type, hidden_attribute_ids: kept });
          }
        }
        if (input.requirements !== undefined) {
          await requirements.setForEntityType({ ...type, requirements: input.requirements });
        }
        if (input.document_requirements !== undefined) {
          await requirements.setDocumentsForEntityType({
            ...type,
            requirements: input.document_requirements
          });
        }
        const identifiers = { workspace, entity_type_id: id };
        for (const identifier of input.identifier_types?.create ?? []) {
          await identifierTypes.create({ ...identifiers, ...identifier });
        }
        for (const identifier of input.identifier_types?.update ?? []) {
          await identifierTypes.update({ ...identifiers, ...identifier });
        }
        if (input.title_attribute_id !== undefined) {
          await entityTypes.setTitleAttribute({
            ...type,
            title_attribute_id: input.title_attribute_id
          });
        }
        // The primary identifier can reference a new type or move away from a removed one.
        if (input.primary_identifier !== undefined) {
          await entityTypes.setPrimaryIdentifier({
            ...type,
            primary_identifier: input.primary_identifier
          });
        }
        if (hidden !== undefined) {
          await entityTypes.setHiddenAttributes({ ...type, hidden_attribute_ids: hidden });
        }
        for (const code of input.identifier_types?.remove ?? []) {
          await identifierTypes.delete({ ...identifiers, code });
        }

        const criteria = input.quality_criteria;
        if (criteria !== undefined) {
          const requireCriterionOfType = async (criterionId: string) => {
            const criterion = await db.quality.getCriterion(workspace, criterionId);
            if (criterion?.entity_type_id !== id) {
              throw new ORPCError('NOT_FOUND', {
                message: 'Criterion not found on this entity type'
              });
            }
          };
          for (const criterion of criteria.create) {
            await quality.createCriterion({ ...identifiers, criterion });
          }
          for (const { id: criterionId, criterion } of criteria.update) {
            await requireCriterionOfType(criterionId);
            await quality.updateCriterion({ workspace, id: criterionId, criterion });
          }
          for (const criterionId of criteria.remove) {
            await requireCriterionOfType(criterionId);
            await quality.deleteCriterion({ workspace, id: criterionId });
          }
        }

        const result = await entityTypes.get(type);
        return saved.warnings === undefined ? result : { ...result, warnings: saved.warnings };
      })
    )
  }
});

export const createEntityTypeDraftsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
