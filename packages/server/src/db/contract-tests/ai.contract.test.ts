import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  AiAltProposalDb,
  AiClassificationDb,
  AiConfigDb,
  AiDefaultAltProposalDb,
  AiProposalDb,
  AiTagProposalDb
} from '../../domain/ai/db/aiDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 12, minute));

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`AI repository (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let attributeId: string;
    let typeId: string;
    let familyId: string;
    let first: string;
    let second: string;
    let categoryId: string;

    const record = async () => {
      const id = randomUUID();
      await db.entities.createEntity({
        id,
        workspace_id: 'default',
        entity_type_id: typeId,
        family_id: familyId,
        parent_id: null,
        variant_definition_id: null,
        axis_key: null,
        status: 'draft',
        created_at: at(0),
        updated_at: at(0)
      });
      return id;
    };

    beforeEach(async () => {
      ({ db, dispose } = await create());
      typeId = randomUUID();
      await db.entities.createEntityType({
        id: typeId,
        workspace_id: 'default',
        code: 'product',
        label: 'Product',
        plugin: null,
        sort_order: 0,
        created_at: at(0),
        updated_at: at(0)
      });
      familyId = randomUUID();
      await db.entities.createFamily({
        id: familyId,
        workspace_id: 'default',
        entity_type_id: typeId,
        code: 'default',
        label: 'Default',
        is_default: true,
        sort_order: 0,
        created_at: at(0),
        updated_at: at(0)
      });
      attributeId = randomUUID();
      await db.attributes.createAttribute({
        id: attributeId,
        workspace_id: 'default',
        code: 'name',
        label: 'Name',
        description: '',
        type: 'text',
        config: {},
        sources: null,
        localizable: false,
        scopable: false,
        overridable: false,
        key_attribute: false,
        scope_kind: 'global',
        scope_id: null,
        sort_order: 0,
        archived: false,
        created_at: at(0),
        updated_at: at(0)
      });
      first = await record();
      second = await record();
      await db.categories.createTree({
        workspace_id: 'default',
        code: 'master',
        label: 'Master',
        kind: 'master',
        catalog_code: null,
        source: null,
        source_version: null,
        source_hash: null,
        retire_old_ids_on: null,
        created_at: at(0)
      });
      categoryId = randomUUID();
      await db.categories.createCategory({
        workspace_id: 'default',
        id: categoryId,
        tree_code: 'master',
        parent_id: null,
        code: 'shoes',
        label: 'Shoes',
        sort_order: 0,
        external_id: null,
        retired_at: null,
        rule: null,
        created_at: at(0)
      });
    });

    afterEach(() => dispose());

    const proposal = (overrides: Partial<AiProposalDb> = {}): AiProposalDb => ({
      id: randomUUID(),
      workspace_id: 'default',
      entity_id: first,
      attribute_id: attributeId,
      locale: '',
      catalog: '',
      channel: '',
      provider: 'llm',
      model: 'model-1',
      value: 'Jacket',
      input: { prompt: 'Name it' },
      base_value: null,
      source_asset_id: null,
      source_name: null,
      source_evidence: null,
      status: 'proposed',
      requested_by: null,
      created_at: at(1),
      decided_by: null,
      decided_at: null,
      ...overrides
    });

    it('keeps the settings of a workspace', async () => {
      const config: AiConfigDb = {
        workspace_id: 'default',
        enabled: true,
        provider: 'openai',
        api_key_enc: 'v1:x',
        base_url: null,
        model: 'model-1',
        temperature: 0.2,
        system_prompt: null,
        anomaly_check: false,
        anomaly_check_max_records: 200,
        updated_at: at(0)
      };
      expect(await db.ai.getConfig('default')).toBeNull();
      await db.ai.saveConfig(config);
      await db.ai.saveConfig({
        ...config,
        enabled: false,
        temperature: null,
        anomaly_check: true,
        anomaly_check_max_records: 50
      });
      expect(await db.ai.getConfig('default')).toEqual({
        ...config,
        enabled: false,
        temperature: null,
        anomaly_check: true,
        anomaly_check_max_records: 50
      });
    });

    it('keeps values of every shape', async () => {
      for (const value of ['text', 0, false, ['a', 'b']]) {
        const stored = proposal({ value, status: 'rejected' });
        await db.ai.insertProposal(stored);
        expect(await db.ai.getProposal('default', stored.id)).toEqual(stored);
      }
    });

    it('keeps the file a value was read from, and moves it with a merge', async () => {
      const row = proposal({
        source_asset_id: 'duplicate',
        source_name: 'sheet.pdf',
        source_evidence: 'Weight: 2 kg'
      });
      await db.ai.insertProposal(row);
      expect(await db.ai.getProposal('default', row.id)).toEqual(row);
      await db.ai.moveProposalSources('default', 'duplicate', 'original');
      expect(await db.ai.getProposal('default', row.id)).toMatchObject({
        source_asset_id: 'original',
        source_name: 'sheet.pdf'
      });
    });

    const asset = async () => {
      const id = randomUUID();
      await db.assets.createAsset({
        id,
        workspace_id: 'default',
        kind: 'image',
        name: 'photo.jpg',
        content_type: 'image/jpeg',
        size: 1,
        sha256: id,
        file_key: id,
        width: 1,
        height: 1,
        duration_ms: null,
        has_thumbnail: false,
        tags: [],
        source: 'uploaded',
        licence: 'unknown',
        licence_holder: null,
        licence_note: null,
        expires_at: null,
        phash: null,
        duplicate_of: null,
        duplicate_kind: null,
        duplicate_dismissed: false,
        created_by: null,
        updated_by: null,
        created_at: at(0),
        updated_at: at(0)
      });
      return id;
    };

    it('keeps tag proposals, one open per asset, tag and provider', async () => {
      const assetId = await asset();
      const tag = (overrides: Partial<AiTagProposalDb> = {}): AiTagProposalDb => ({
        id: randomUUID(),
        workspace_id: 'default',
        asset_id: assetId,
        tag: 'red',
        provider: 'llm',
        model: 'model-1',
        input: { prompt: 'Tag it' },
        status: 'proposed',
        requested_by: null,
        created_at: at(1),
        decided_by: null,
        decided_at: null,
        ...overrides
      });
      const red = tag();
      const boot = tag({ tag: 'boot', created_at: at(2) });
      await db.ai.insertTagProposal(red);
      await db.ai.insertTagProposal(boot);
      await expect(db.ai.insertTagProposal(tag())).rejects.toMatchObject({ code: 'unique' });
      expect(await db.ai.getTagProposal('default', red.id)).toEqual(red);
      const list = async (query: object) =>
        (await db.ai.listTagProposals('default', { status: 'proposed', limit: 10, ...query })).map(
          row => row.id
        );
      expect(await list({})).toEqual([boot.id, red.id]);
      expect(await list({ before: boot })).toEqual([red.id]);
      expect(await list({ asset_id: 'other' })).toEqual([]);
      expect(await db.ai.countOpenTagProposals('default')).toBe(2);
      expect(await db.ai.closeTagProposal('default', red.id, 'rejected', null, at(3))).toBe(true);
      expect(await db.ai.closeTagProposal('default', red.id, 'accepted', null, at(4))).toBe(false);
      expect(await db.ai.countOpenTagProposals('default')).toBe(1);
      await db.assets.deleteAsset('default', assetId);
      expect(await db.ai.getTagProposal('default', boot.id)).toBeNull();
    });

    it('keeps alt text proposals, one open per link, locale and provider', async () => {
      const assetId = await asset();
      const entityId = await record();
      const link = (id: string) => ({
        workspace_id: 'default',
        id,
        entity_id: entityId,
        asset_id: assetId,
        role_code: 'main',
        sort_order: 0,
        created_by: null,
        created_at: at(0)
      });
      const linkId = randomUUID();
      await db.assetLinks.createLink(link(linkId));
      const alt = (overrides: Partial<AiAltProposalDb> = {}): AiAltProposalDb => ({
        id: randomUUID(),
        workspace_id: 'default',
        link_id: linkId,
        locale: 'en',
        text: 'A red boot',
        provider: 'llm',
        model: 'model-1',
        input: { prompt: 'Describe it' },
        status: 'proposed',
        requested_by: null,
        created_at: at(1),
        decided_by: null,
        decided_at: null,
        ...overrides
      });
      const english = alt();
      const swedish = alt({ locale: 'sv-SE', created_at: at(2) });
      await db.ai.insertAltProposal(english);
      await db.ai.insertAltProposal(swedish);
      await expect(db.ai.insertAltProposal(alt())).rejects.toMatchObject({ code: 'unique' });
      expect(await db.ai.getAltProposal('default', english.id)).toEqual(english);
      const open = async (...links: string[]) =>
        (await db.ai.listOpenAltProposals('default', links)).map(row => row.id);
      expect(await open(linkId)).toEqual([swedish.id, english.id]);
      expect(await open('other')).toEqual([]);
      expect(await open()).toEqual([]);
      expect(await db.ai.closeAltProposal('default', english.id, 'rejected', null, at(3))).toBe(
        true
      );
      expect(await db.ai.closeAltProposal('default', english.id, 'accepted', null, at(4))).toBe(
        false
      );
      expect(await open(linkId)).toEqual([swedish.id]);
      // A decided proposal no longer blocks a new one
      await db.ai.insertAltProposal(alt({ created_at: at(5) }));
      await db.assetLinks.deleteLink('default', linkId);
      expect(await db.ai.getAltProposal('default', swedish.id)).toBeNull();
    });

    it('keeps default alt text proposals, one open per asset, locale and provider', async () => {
      const assetId = await asset();
      const alt = (overrides: Partial<AiDefaultAltProposalDb> = {}): AiDefaultAltProposalDb => ({
        id: randomUUID(),
        workspace_id: 'default',
        asset_id: assetId,
        locale: 'en',
        text: 'A red boot',
        provider: 'llm',
        model: 'model-1',
        input: { prompt: 'Describe it' },
        status: 'proposed',
        requested_by: null,
        created_at: at(1),
        decided_by: null,
        decided_at: null,
        ...overrides
      });
      const english = alt();
      const swedish = alt({ locale: 'sv-SE', created_at: at(2) });
      await db.ai.insertDefaultAltProposal(english);
      await db.ai.insertDefaultAltProposal(swedish);
      await expect(db.ai.insertDefaultAltProposal(alt())).rejects.toMatchObject({ code: 'unique' });
      expect(await db.ai.getDefaultAltProposal('default', english.id)).toEqual(english);
      const open = async (id: string) =>
        (await db.ai.listOpenDefaultAltProposals('default', id)).map(row => row.id);
      expect(await open(assetId)).toEqual([swedish.id, english.id]);
      expect(await open('other')).toEqual([]);
      const close = (minute: number) =>
        db.ai.closeDefaultAltProposal('default', english.id, 'rejected', null, at(minute));
      expect(await close(3)).toBe(true);
      expect(await close(4)).toBe(false);
      expect(await open(assetId)).toEqual([swedish.id]);
      // A decided proposal no longer blocks a new one
      await db.ai.insertDefaultAltProposal(alt({ created_at: at(5) }));
      await db.assets.deleteAsset('default', assetId);
      expect(await db.ai.getDefaultAltProposal('default', swedish.id)).toBeNull();
    });

    it('takes one open proposal of a provider for a value', async () => {
      const open = proposal();
      await db.ai.insertProposal(open);
      await expect(db.ai.insertProposal(proposal())).rejects.toMatchObject({ code: 'unique' });
      await db.ai.insertProposal(proposal({ provider: 'other' }));

      expect(await db.ai.closeProposal('default', open.id, 'replaced', null, at(2))).toBe(true);
      expect(await db.ai.closeProposal('default', open.id, 'accepted', null, at(3))).toBe(false);
      const next = proposal({ created_at: at(0) });
      await db.ai.insertProposal(next);
      // The open one, even when a decided one is newer
      expect((await db.ai.latestProposal(next))?.id).toBe(next.id);
    });

    it('lists by status, newest first and in pages', async () => {
      const older = proposal({ created_at: at(1) });
      const newer = proposal({ entity_id: second, created_at: at(2) });
      await db.ai.insertProposal(older);
      await db.ai.insertProposal(newer);
      const list = async (query: object) =>
        (await db.ai.listProposals('default', { status: 'proposed', limit: 10, ...query })).map(
          row => row.id
        );
      expect(await list({})).toEqual([newer.id, older.id]);
      expect(await list({ limit: 1 })).toEqual([newer.id]);
      expect(await list({ before: newer })).toEqual([older.id]);
      expect(await list({ entity_id: first })).toEqual([older.id]);
      expect(await list({ status: 'accepted' })).toEqual([]);
    });

    it('finds the records with an open proposal for a value', async () => {
      await db.ai.insertProposal(proposal());
      await db.ai.insertProposal(proposal({ provider: 'other' }));
      await db.ai.insertProposal(proposal({ entity_id: second, status: 'rejected' }));
      const open = (value: object, ids: string[]) =>
        db.ai.listOpenProposalEntityIds(
          'default',
          { attribute_id: attributeId, locale: '', catalog: '', channel: '', ...value },
          ids
        );
      expect(await open({}, [first, second])).toEqual([first]);
      expect(await open({ locale: 'en' }, [first])).toEqual([]);
      expect(await open({}, [second])).toEqual([]);
      expect(await open({}, [])).toEqual([]);
    });

    it('moves proposals to another record, keeping its open ones', async () => {
      const moved = proposal({ provider: 'other' });
      const clash = proposal();
      const kept = proposal({ entity_id: second });
      for (const row of [moved, clash, kept]) await db.ai.insertProposal(row);
      await db.ai.moveProposals('default', first, second, at(5));

      expect(await db.ai.getProposal('default', moved.id)).toMatchObject({
        entity_id: second,
        status: 'proposed'
      });
      expect(await db.ai.getProposal('default', clash.id)).toMatchObject({
        entity_id: second,
        status: 'replaced'
      });
      expect(await db.ai.getProposal('default', kept.id)).toMatchObject({ status: 'proposed' });
    });

    const classification = (overrides: Partial<AiClassificationDb> = {}): AiClassificationDb => ({
      id: randomUUID(),
      workspace_id: 'default',
      entity_id: first,
      kind: 'category',
      tree_code: 'master',
      category_id: categoryId,
      family_id: null,
      confidence: 0.75,
      reason: 'A shoe',
      provider: 'llm',
      model: 'model-1',
      input: { prompt: 'Classify it' },
      base_family: null,
      status: 'proposed',
      requested_by: null,
      created_at: at(1),
      decided_by: null,
      decided_at: null,
      ...overrides
    });
    const familyProposal = (overrides: Partial<AiClassificationDb> = {}) =>
      classification({
        kind: 'family',
        tree_code: '',
        category_id: null,
        family_id: familyId,
        base_family: familyId,
        reason: null,
        ...overrides
      });

    it('keeps classifications of both kinds', async () => {
      const category = classification();
      const family = familyProposal({ status: 'rejected', decided_at: at(2) });
      await db.ai.insertClassification(category);
      await db.ai.insertClassification(family);
      expect(await db.ai.getClassification('default', category.id)).toEqual(category);
      expect(await db.ai.getClassification('default', family.id)).toEqual(family);
      expect(await db.ai.getClassification('default', 'missing')).toBeNull();
    });

    it('takes one open proposal of a provider for a category or family', async () => {
      const open = classification();
      await db.ai.insertClassification(open);
      await expect(db.ai.insertClassification(classification())).rejects.toMatchObject({
        code: 'unique'
      });
      await db.ai.insertClassification(classification({ provider: 'other' }));
      await db.ai.insertClassification(familyProposal());

      expect(
        (await db.ai.openClassifications('default', first, 'category', 'master', 'llm')).map(
          row => row.id
        )
      ).toEqual([open.id]);
      expect(await db.ai.closeClassification('default', open.id, 'replaced', null, at(2))).toBe(
        true
      );
      expect(await db.ai.closeClassification('default', open.id, 'accepted', null, at(3))).toBe(
        false
      );
      await db.ai.insertClassification(classification());
    });

    it('lists classifications by status, kind and confidence, newest first', async () => {
      const older = classification({ created_at: at(1), confidence: 0.9 });
      const newer = familyProposal({ entity_id: second, created_at: at(2), confidence: 0.3 });
      await db.ai.insertClassification(older);
      await db.ai.insertClassification(newer);
      const list = async (query: object) =>
        (
          await db.ai.listClassifications('default', { status: 'proposed', limit: 10, ...query })
        ).map(row => row.id);
      expect(await list({})).toEqual([newer.id, older.id]);
      expect(await list({ limit: 1 })).toEqual([newer.id]);
      expect(await list({ before: newer })).toEqual([older.id]);
      expect(await list({ entity_id: first })).toEqual([older.id]);
      expect(await list({ kind: 'family' })).toEqual([newer.id]);
      expect(await list({ min_confidence: 0.5 })).toEqual([older.id]);
      expect(await list({ status: 'accepted' })).toEqual([]);
    });

    it('moves classifications to another record, keeping its open ones', async () => {
      const moved = familyProposal();
      const clash = classification();
      const kept = classification({ entity_id: second });
      for (const row of [moved, clash, kept]) await db.ai.insertClassification(row);
      await db.ai.moveProposals('default', first, second, at(5));

      expect(await db.ai.getClassification('default', moved.id)).toMatchObject({
        entity_id: second,
        status: 'proposed'
      });
      expect(await db.ai.getClassification('default', clash.id)).toMatchObject({
        entity_id: second,
        status: 'replaced'
      });
      expect(await db.ai.getClassification('default', kept.id)).toMatchObject({
        status: 'proposed'
      });
    });

    it('removes classifications with their record or category', async () => {
      const gone = classification();
      const onSecond = classification({ entity_id: second });
      await db.ai.insertClassification(gone);
      await db.ai.insertClassification(onSecond);
      await db.entities.deleteEntity('default', first);
      expect(await db.ai.getClassification('default', gone.id)).toBeNull();
      await db.categories.deleteCategory('default', categoryId);
      expect(await db.ai.getClassification('default', onSecond.id)).toBeNull();
    });

    it('removes the proposals of a deleted record', async () => {
      const row = proposal();
      await db.ai.insertProposal(row);
      await db.entities.deleteEntity('default', first);
      expect(await db.ai.getProposal('default', row.id)).toBeNull();
    });
  });
}
