import { refreshAllCompleteness } from '../completeness/completenessService';
import { type Locale, localesContract } from '@hyllahq/api-types/localesContract';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { type AuthenticatedEvent, auditContextOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, orConflict, requireWorkspace } from '../../utils/orpcHelpers';
import { recordAudit, snapshot } from '../audit/auditService';
import { rebuildAllProjections } from '../values/valueService';
import { fallbackChain, type LocaleDb, type LocaleInput } from './db/localesDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(localesContract).$context<Context>().use(enforceAccess);

const toLocale = ({ workspace_id, created_at, ...locale }: LocaleDb): Locale => ({
  ...locale,
  workspace: workspace_id,
  created_at: created_at.toISOString()
});

/** Logs a change to a locale in the transaction that makes it. */
const auditLocale = (
  tx: DatabaseAdapter,
  context: Context,
  workspace: string,
  action: 'create' | 'update' | 'delete',
  before: LocaleDb | undefined,
  after: LocaleDb | undefined
) => {
  const locale = (after ?? before)!;
  return recordAudit(tx, auditContextOf(context.event, workspace), [
    {
      kind: 'locale',
      targetId: locale.code,
      label: locale.label,
      action,
      old: before && snapshot(before),
      new: after && snapshot(after)
    }
  ]);
};

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

/** The fallback must exist and must not lead back to the locale, directly or through other locales. */
const checkFallback = (locales: readonly LocaleDb[], code: string, fallback: string | null) => {
  if (fallback === null) return;
  if (fallback === code) throw badRequest('A locale cannot fall back to itself');
  if (!locales.some(locale => locale.code === fallback)) {
    throw badRequest(`Fallback locale '${fallback}' not found`);
  }
  if (fallbackChain(locales, fallback).includes(code)) {
    throw badRequest(`The fallback would make a cycle through '${fallback}'`);
  }
};

const requireLocale = async (db: DatabaseAdapter, workspace: string, code: string) => {
  await requireWorkspace(db, workspace);
  return found(await db.locales.getLocale(workspace, code), 'Locale not found');
};

/** Runs a change in a transaction, one at a time per workspace, so that what it reads stays current. */
const changeLocales = <T>(
  context: Context,
  workspace: string,
  change: (tx: DatabaseAdapter) => Promise<T>
) =>
  context.db.core.transaction(async tx => {
    await tx.locales.lockLocales(workspace);
    return change(tx);
  });

const inUse = () =>
  new ORPCError('CONFLICT', {
    message:
      'The locale is still used by a channel, another locale, a value, a member grant or localized asset data'
  });

const router = base.router({
  locales: {
    list: base.locales.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      return (await context.db.locales.listLocales(input.workspace)).map(toLocale);
    }),

    create: base.locales.create.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      const locale: LocaleInput = {
        workspace_id: input.workspace,
        code: input.code,
        label: input.label,
        fallback_code: input.fallback_code,
        enabled: true,
        review_translations: input.review_translations,
        created_at: new Date()
      };
      return orConflict(
        changeLocales(context, input.workspace, async tx => {
          // A new locale has nothing pointing at it, so its fallback cannot make a cycle
          checkFallback(
            await tx.locales.listLocales(input.workspace),
            input.code,
            input.fallback_code
          );
          await tx.locales.createLocale(locale);
          const created = await requireLocale(tx, input.workspace, input.code);
          await auditLocale(tx, context, input.workspace, 'create', undefined, created);
          return toLocale(created);
        }),
        'Locale'
      );
    }),

    update: base.locales.update.handler(({ input, context }) =>
      changeLocales(context, input.workspace, async tx => {
        const existing = await requireLocale(tx, input.workspace, input.locale);
        const fallback =
          input.fallback_code === undefined ? existing.fallback_code : input.fallback_code;
        checkFallback(await tx.locales.listLocales(input.workspace), existing.code, fallback);
        const isModelLanguage = input.is_model_language ?? existing.is_model_language;
        const enabled = input.enabled ?? existing.enabled;
        if (isModelLanguage && !enabled) {
          throw badRequest('The model language cannot be switched off');
        }
        const updated = {
          ...existing,
          label: input.label ?? existing.label,
          fallback_code: fallback,
          enabled,
          review_translations: input.review_translations ?? existing.review_translations,
          is_model_language: isModelLanguage
        };
        await tx.locales.updateLocale(input.workspace, existing.code, updated);
        if (isModelLanguage && !existing.is_model_language) {
          await tx.locales.setModelLanguage(input.workspace, existing.code);
        }
        await auditLocale(tx, context, input.workspace, 'update', existing, updated);
        // The stored projection bakes in fallbacks, so a changed chain makes it stale. Rebuilt under
        // the lock, so that a rebuild with an older chain cannot overwrite a newer one.
        if (fallback !== existing.fallback_code) {
          await rebuildAllProjections(tx, input.workspace);
        } else if (updated.enabled !== existing.enabled) {
          await refreshAllCompleteness(tx, input.workspace);
        }
        return toLocale(updated);
      })
    ),

    delete: base.locales.delete.handler(async ({ input, context }) => {
      try {
        await changeLocales(context, input.workspace, async tx => {
          const existing = await requireLocale(tx, input.workspace, input.locale);
          if (await tx.locales.isLocaleInUse(input.workspace, input.locale)) throw inUse();
          if (
            existing.is_model_language &&
            (await tx.locales.listLocales(input.workspace)).length > 1
          ) {
            throw new ORPCError('CONFLICT', {
              message:
                'The names of the data model are in this locale. Choose another model language first'
            });
          }
          await tx.locales.deleteModelLabels(input.workspace, input.locale);
          await tx.locales.deleteLocale(input.workspace, input.locale);
          await tx.glossary.deleteTermsOfLocale(input.workspace, input.locale);
          await tx.translationMemory.deleteLocale(input.workspace, input.locale);
          await auditLocale(tx, context, input.workspace, 'delete', existing, undefined);
        });
      } catch (error) {
        // Something else, such as a channel, can start using the locale after the check
        if (error instanceof DatabaseError && error.code === 'foreign') throw inUse();
        throw error;
      }
      return { ok: true };
    })
  }
});

/** For importing a model, which makes the same changes as these procedures. */
export { router as localesRouter };

export const createLocalesHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
