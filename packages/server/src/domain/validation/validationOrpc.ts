import { validationContract } from '@hyllahq/api-types/validationContract';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { modelLabeller } from '../locales/modelLabels';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import type { EntityDb } from '../entities/db/entitiesDatabase';
import type { ChannelDb } from '../locales/db/localesDatabase';
import { exportedOf, sentToChannel, loadRecordTree } from '../readiness/readinessService';
import { attributeToFix, judge, judgedLocales, loadChecks, mayKnow } from '../rules/ruleChecks';
import { effectiveRequirements } from '../entities/familyRules';
import { loadAttributeSet } from '../requirements/requirementsOrpc';
import { readValues } from '../values/valueService';
import { brokenRules } from './valueIssues';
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
  catalog: string | null;
  channel: string | null;
  code: 'required' | 'invalid' | 'check';
  message: string;
};

/** Whether the channel is sent the record itself, rather than its variants or its parent. */
const isSentTo = async (db: DatabaseAdapter, channel: ChannelDb, entity: EntityDb) => {
  const tree = await loadRecordTree(db, entity.workspace_id, entity.id);
  return (
    exportedOf(tree, channel.syndication_level ?? 0).includes(entity.id) &&
    (await sentToChannel(db, entity.workspace_id, channel, [entity.id])).length > 0
  );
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

      const nameOf = await modelLabeller(db, input.workspace, context.event);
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
            catalog: null,
            channel: channel.code,
            code: 'required',
            message: `${nameOf(attribute)} is required for ${channel.label}${locale ? ` (${locale})` : ''}`
          });
        }
      }

      // Stored values that break a rule: warnings, and values saved before a rule was tightened
      for (const candidate of await db.values.listCandidates(input.workspace, [input.id])) {
        const attribute = attributes.get(candidate.attribute_id);
        if (!attribute || candidate.state !== 'active' || !inSet.has(attribute.id)) continue;
        const messages = await brokenRules(db, input.workspace, input.id, attribute, candidate);
        for (const message of messages) {
          issues.push({
            attribute_id: attribute.id,
            locale: candidate.locale === '' ? null : candidate.locale,
            catalog: candidate.catalog === '' ? null : candidate.catalog,
            channel: candidate.channel === '' ? null : candidate.channel,
            code: 'invalid',
            message: `${nameOf(attribute)}: ${message}`
          });
        }
      }
      const reach = await viewableValues(
        db,
        context.event.context.access!,
        input.workspace,
        input.id
      );
      for (const check of await loadChecks(db, input.workspace)) {
        if (check.entity_type_id !== entity.entity_type_id) continue;
        for (const code of check.channels) {
          const channel = channels.get(code);
          if (!channel || !(await isSentTo(db, channel, entity))) continue;
          const locales = channel.locale_codes.filter(locale => enabled.has(locale)).toSorted();
          for (const locale of judgedLocales(check, locales)) {
            const sent = await readValues(db, input.workspace, input.id, { locale, channel: code });
            const { failed } = judge(check, entity, sent);
            const attributeId = attributeToFix(check, failed) ?? [...check.attributes.keys()][0];
            if (failed.length === 0 || !mayKnow(check, locale, sent, reach)) continue;
            // Readiness has those that are only about the family
            if (attributeId === undefined) continue;
            issues.push({
              attribute_id: attributeId,
              locale: check.localized ? locale : null,
              catalog: null,
              channel: code,
              code: 'check',
              message: `${check.message} (${channel.label}${check.localized ? `, ${locale}` : ''})`
            });
          }
        }
      }
      // Judged on all values, so that hidden ones are not reported missing; then narrowed
      return {
        issues: issues.filter(issue => reach(issue.attribute_id, issue.locale ?? ''))
      };
    })
  }
});

export const createValidationHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
