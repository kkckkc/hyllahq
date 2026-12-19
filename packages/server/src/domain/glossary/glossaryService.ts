import { type GlossaryTerm, MAX_GLOSSARY_TERM_LENGTH } from '@hyllahq/api-types/glossaryContract';
import { localeCodeSchema } from '@hyllahq/api-types/localesContract';
import { ORPCError } from '@orpc/server';
import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { type AuditContext, recordAudit, snapshot } from '../audit/auditService';
import { formatCsvRecord, parseCsv, unprotectField, UTF8_BOM } from '../transfers/csv';
import type { GlossaryTermDb } from './db/glossaryDatabase';

const MAX_ERRORS = 100;
const COLUMNS = ['locale', 'term', 'translation'] as const;

type TermInput = { locale: string; term: string; translation: string | null };

export const toApiTerm = ({ id, locale, term, translation, updated_at }: GlossaryTermDb) =>
  ({
    id,
    locale,
    term,
    translation,
    updated_at: updated_at.toISOString()
  }) satisfies GlossaryTerm;

/** A term of a locale is one term however it is written. */
const keyOf = ({ locale, term }: Pick<TermInput, 'locale' | 'term'>) =>
  JSON.stringify([locale, term.toLowerCase()]);

/** Why the term cannot be in the glossary, or null. */
const problemOf = (input: TermInput, locales: ReadonlySet<string>) => {
  if (input.locale !== '' && !locales.has(input.locale)) {
    return `Locale '${input.locale}' not found`;
  }
  if (input.locale === '' && input.translation !== null) {
    return 'A term for every language can only be one that is not translated';
  }
  return null;
};

const localeCodes = async (db: DatabaseAdapter, workspace: string) =>
  new Set((await db.locales.listLocales(workspace)).map(locale => locale.code));

const audit = (
  tx: DatabaseAdapter,
  context: AuditContext,
  changes: { before?: GlossaryTermDb | undefined; after?: GlossaryTermDb | undefined }[]
) =>
  recordAudit(
    tx,
    context,
    changes.map(({ before, after }) => ({
      kind: 'glossary_term' as const,
      targetId: (after ?? before)!.id,
      label: (after ?? before)!.term,
      action: before === undefined ? 'create' : after === undefined ? 'delete' : 'update',
      old: before && snapshot(before),
      new: after && snapshot(after)
    }))
  );

const duplicate = () =>
  new ORPCError('CONFLICT', { message: 'The term is already in the glossary of the language' });

/** Writes a new term, or changes the one with the id. */
export const saveTerm = async (
  db: DatabaseAdapter,
  context: AuditContext,
  input: TermInput & { id?: string }
) => {
  const workspace = context.workspaceId;
  const problem = problemOf(input, await localeCodes(db, workspace));
  if (problem !== null) throw new ORPCError('BAD_REQUEST', { message: problem });
  try {
    return await db.core.transaction(async tx => {
      const before =
        input.id === undefined ? undefined : await tx.glossary.getTerm(workspace, input.id);
      if (before === null) throw new ORPCError('NOT_FOUND', { message: 'Term not found' });
      const terms = await tx.glossary.listTerms(workspace, [input.locale]);
      if (terms.some(other => other.id !== input.id && keyOf(other) === keyOf(input))) {
        throw duplicate();
      }
      const now = new Date();
      const term: GlossaryTermDb = {
        id: before?.id ?? randomUUID(),
        workspace_id: workspace,
        locale: input.locale,
        term: input.term,
        translation: input.translation,
        created_at: before?.created_at ?? now,
        updated_at: now
      };
      await (before ? tx.glossary.updateTerm(term) : tx.glossary.insertTerm(term));
      await audit(tx, context, [{ before, after: term }]);
      return toApiTerm(term);
    });
  } catch (error) {
    // Added by someone else meanwhile
    if (error instanceof DatabaseError && error.code === 'unique') throw duplicate();
    throw error;
  }
};

export const deleteTerm = (db: DatabaseAdapter, context: AuditContext, id: string) =>
  db.core.transaction(async tx => {
    const before = await tx.glossary.getTerm(context.workspaceId, id);
    if (before === null) throw new ORPCError('NOT_FOUND', { message: 'Term not found' });
    await tx.glossary.deleteTerm(context.workspaceId, id);
    await audit(tx, context, [{ before }]);
    return { ok: true };
  });

export const exportGlossary = async (db: DatabaseAdapter, workspace: string) => ({
  csv:
    UTF8_BOM +
    [
      formatCsvRecord(COLUMNS),
      ...(await db.glossary.listTerms(workspace)).map(term =>
        formatCsvRecord([term.locale, term.term, term.translation ?? ''])
      )
    ].join('')
});

/** The terms of a CSV file, and what is wrong with the rows that are not terms. */
const readTerms = (csv: string, locales: ReadonlySet<string>) => {
  const [header = [], ...records] = parseCsv(csv);
  const names = header.map(name => name.trim().toLowerCase());
  const indexes = COLUMNS.map(column => names.indexOf(column));
  const errors: { row: number; message: string }[] = [];
  const terms = new Map<string, TermInput>();
  const missing = COLUMNS.filter((_, at) => indexes[at]! < 0);
  if (missing.length > 0) {
    errors.push({ row: 1, message: `The file has no column '${missing.join("', '")}'` });
    return { terms, errors };
  }
  records.forEach((record, at) => {
    if (record.every(field => field.trim() === '')) return;
    // A spreadsheet counts the header as the first row
    const row = at + 2;
    const [locale, term, translation] = indexes.map(index =>
      unprotectField(record[index] ?? '').trim()
    ) as [string, string, string];
    const input = { locale, term, translation: translation === '' ? null : translation };
    const problem =
      term === ''
        ? 'The term is missing'
        : Math.max(term.length, translation.length) > MAX_GLOSSARY_TERM_LENGTH
          ? `A term and its translation have at most ${MAX_GLOSSARY_TERM_LENGTH} characters`
          : locale !== '' && !localeCodeSchema.safeParse(locale).success
            ? `'${locale}' is not a language code`
            : (problemOf(input, locales) ??
              (terms.has(keyOf(input)) ? 'The term is in the file twice' : null));
    if (problem === null) terms.set(keyOf(input), input);
    else errors.push({ row, message: problem });
  });
  return { terms, errors };
};

export const importGlossary = async (db: DatabaseAdapter, context: AuditContext, csv: string) => {
  const workspace = context.workspaceId;
  const { terms, errors } = readTerms(csv, await localeCodes(db, workspace));
  if (errors.length > 0) {
    return { created: 0, updated: 0, errors: errors.slice(0, MAX_ERRORS) };
  }
  return db.core.transaction(async tx => {
    const existing = new Map((await tx.glossary.listTerms(workspace)).map(t => [keyOf(t), t]));
    const changes: { before?: GlossaryTermDb | undefined; after: GlossaryTermDb }[] = [];
    const now = new Date();
    for (const [key, input] of terms) {
      const before = existing.get(key);
      if (before && before.term === input.term && before.translation === input.translation) {
        continue;
      }
      const after: GlossaryTermDb = {
        id: before?.id ?? randomUUID(),
        workspace_id: workspace,
        ...input,
        created_at: before?.created_at ?? now,
        updated_at: now
      };
      await (before ? tx.glossary.updateTerm(after) : tx.glossary.insertTerm(after));
      changes.push({ before, after });
    }
    await audit(tx, context, changes);
    const updated = changes.filter(change => change.before !== undefined).length;
    return { created: changes.length - updated, updated, errors: [] };
  });
};
