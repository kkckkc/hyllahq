import { validationContract } from '@hyllahq/api-types/validationContract';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { effectiveRequirements } from '../entities/familyRules';
import { loadAttributeSet } from '../requirements/requirementsOrpc';
import { AttributeValueError } from '@hyllahq/api-types/attributeTypes/definition';
import { parseAttributeValue } from '../attributes/attributeValues';
import type { AttributeDefinition } from '../attributes/attributeValues';
import { readValues, uniqueConflict } from '../values/valueService';
import { viewableValues } from '../workspace/recordAccess';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(validationContract).$context<Context>().use(enforceAccess);

const isEmpty = (value: unknown) =>
  value === null ||
  value === undefined ||
  value === '' ||
  (Array.isArray(value) && value.length === 0);

type Issue = {
  attribute_id: string;
  locale: string | null;
  channel: string | null;
  code: 'required' | 'invalid';
  message: string;
};

const router = base.router({
  validation: {
    check: base.validation.check.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      const entity = found(
        await db.entities.getEntity(input.workspace, input.id),
        'Entity not found'
      );
      const inSet = new Set(
        await loadAttributeSet(db, input.workspace, entity.family_id, entity.entity_type_id)
      );
      const all = await db.requirements.listRequirements(input.workspace);
      const requirements = effectiveRequirements(
        all.filter(r => r.owner_kind === 'entity_type' && r.owner_id === entity.entity_type_id),
        all.filter(r => r.owner_kind === 'family' && r.owner_id === entity.family_id)
      ).filter(r => inSet.has(r.attribute_id));

      const attributes = new Map(
        (await db.attributes.listAttributes(input.workspace, false)).map(a => [a.id, a])
      );
      const channels = new Map(
        (await db.locales.listChannels(input.workspace)).map(c => [c.code, c])
      );
      const enabled = new Set(
        (await db.locales.listLocales(input.workspace)).filter(l => l.enabled).map(l => l.code)
      );

      const cache = new Map<string, Promise<Set<string>>>();
      const filled = (locale: string, channel: string) => {
        const key = `${locale}\u0000${channel}`;
        const cached = cache.get(key);
        if (cached) return cached;
        const loaded = readValues(db, input.workspace, input.id, {
          locale,
          channel
        }).then(values => new Set(values.filter(v => !isEmpty(v.value)).map(v => v.attribute_id)));
        cache.set(key, loaded);
        return loaded;
      };

      const issues: Issue[] = [];
      for (const requirement of requirements) {
        const attribute = attributes.get(requirement.attribute_id);
        const channel = channels.get(requirement.channel);
        if (!attribute || !channel) continue;
        const locales = attribute.localizable
          ? channel.locale_codes.filter(code => enabled.has(code)).toSorted()
          : [null];
        for (const locale of locales) {
          const present = await filled(locale ?? '', attribute.scopable ? channel.code : '');
          if (present.has(attribute.id)) continue;
          issues.push({
            attribute_id: attribute.id,
            locale,
            channel: channel.code,
            code: 'required',
            message: `${attribute.label} is required for ${channel.label}${locale ? ` (${locale})` : ''}`
          });
        }
      }

      // Stored values that break a rule: warnings, and values saved before a rule was tightened
      for (const candidate of await db.values.listCandidates(input.workspace, [input.id])) {
        const attribute = attributes.get(candidate.attribute_id);
        if (!attribute || candidate.state !== 'active' || !inSet.has(attribute.id)) continue;
        const messages: string[] = [];
        try {
          parseAttributeValue(
            {
              type: attribute.type,
              config: attribute.config
            } as AttributeDefinition,
            candidate.value,
            { previous: candidate.value, warnings: messages }
          );
          const conflict = await uniqueConflict(
            db,
            input.workspace,
            attribute,
            {
              entityId: input.id,
              locale: candidate.locale,
              channel: candidate.channel
            },
            candidate.value
          );
          if (conflict !== null) messages.push(conflict);
        } catch (error) {
          if (!(error instanceof AttributeValueError)) throw error;
          messages.push(error.message);
        }
        for (const message of messages) {
          issues.push({
            attribute_id: attribute.id,
            locale: candidate.locale === '' ? null : candidate.locale,
            channel: candidate.channel === '' ? null : candidate.channel,
            code: 'invalid',
            message: `${attribute.label}: ${message}`
          });
        }
      }
      // Judged on all values, so that hidden ones are not reported missing; then narrowed
      const readable = await viewableValues(
        db,
        context.event.context.access!,
        input.workspace,
        input.id
      );
      return {
        issues: issues.filter(issue => readable(issue.attribute_id, issue.locale ?? ''))
      };
    })
  }
});

export const createValidationHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
