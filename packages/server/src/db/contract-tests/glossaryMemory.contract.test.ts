import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GlossaryTermDb } from '../../domain/glossary/db/glossaryDatabase';
import type { MemoryEntryDb } from '../../domain/translationMemory/db/translationMemoryDatabase';
import { normalizeText } from '../../domain/translationMemory/score';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');

const term = (id: string, locale: string, value: string): GlossaryTermDb => ({
  id,
  workspace_id: 'default',
  locale,
  term: value,
  translation: locale === '' ? null : `${value}-${locale}`,
  created_at: now,
  updated_at: now
});

const entry = (entityId: string, source: string, target = 'target'): MemoryEntryDb => ({
  workspace_id: 'default',
  entity_id: entityId,
  attribute_id: 'name',
  locale: 'sv-SE',
  catalog: '',
  channel: '',
  source_locale: 'en',
  source_text: source,
  source_normalized: normalizeText(source),
  source_length: normalizeText(source).length,
  target_text: target,
  origin: 'ui',
  updated_at: now
});

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`glossary and translation memory (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;

    beforeEach(async () => {
      ({ db, dispose } = await create());
    });
    afterEach(() => dispose());

    const find = async (text: string) =>
      (
        await db.translationMemory.candidates({
          workspaceId: 'default',
          sourceLocale: 'en',
          locale: 'sv-SE',
          text: normalizeText(text),
          minLength: 0,
          maxLength: 1000,
          limit: 10
        })
      ).map(found => `${found.entity_id}:${found.target_text}`);

    it('keeps one glossary term per language, ignoring case', async () => {
      await db.glossary.insertTerm(term('1', 'sv-SE', 'Jacket'));
      await db.glossary.insertTerm(term('2', '', 'Acme'));
      await db.glossary.insertTerm(term('3', 'de', 'jacket'));
      await expect(db.glossary.insertTerm(term('4', 'sv-SE', 'JACKET'))).rejects.toMatchObject({
        code: 'unique'
      });
      expect((await db.glossary.listTerms('default', ['sv-SE', ''])).map(t => t.id)).toEqual([
        '2',
        '1'
      ]);
      await db.glossary.updateTerm({ ...term('1', 'sv-SE', 'Coat'), translation: null });
      expect(await db.glossary.getTerm('default', '1')).toMatchObject({
        term: 'Coat',
        translation: null,
        created_at: now
      });
      await db.glossary.deleteTermsOfLocale('default', 'de');
      expect(await db.glossary.deleteTerm('default', '2')).toBe(true);
      expect((await db.glossary.listTerms('default')).map(t => t.id)).toEqual(['1']);
    });

    it('finds identical, similar and very short sources', async () => {
      await db.translationMemory.remember(entry('a', 'Waterproof shell jacket'));
      await db.translationMemory.remember(entry('b', 'Waterproof shell jackets'));
      await db.translationMemory.remember(entry('c', 'Xl'));
      await db.translationMemory.remember(entry('d', 'Camping stove'));
      expect(await find('Waterproof shell jacket')).toEqual(['a:target', 'b:target']);
      expect(await find('XL')).toEqual(['c:target']);
      // A quote in the text is not part of a search expression
      expect(await find('"Waterproof" shell jacket')).toContain('a:target');
    });

    it('replaces the entry of a value, unless only new ones are added', async () => {
      await db.translationMemory.remember(entry('a', 'Camping stove', 'first'));
      await db.translationMemory.remember(entry('a', 'Gas burner', 'second'));
      await db.translationMemory.rememberIfNew(entry('a', 'Gas burner', 'third'));
      expect(await find('Gas burner')).toEqual(['a:second']);
      expect(await find('Camping stove')).toEqual([]);
      await db.translationMemory.deleteLocale('default', 'en');
      expect(await find('Gas burner')).toEqual([]);
    });
  });
}
