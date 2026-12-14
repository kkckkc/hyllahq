import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AiConfigDb, AiProposalDb } from '../../domain/ai/db/aiDatabase';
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
    });

    afterEach(() => dispose());

    const proposal = (overrides: Partial<AiProposalDb> = {}): AiProposalDb => ({
      id: randomUUID(),
      workspace_id: 'default',
      entity_id: first,
      attribute_id: attributeId,
      locale: '',
      channel: '',
      provider: 'llm',
      model: 'model-1',
      value: 'Jacket',
      input: { prompt: 'Name it' },
      base_value: null,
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
        updated_at: at(0)
      };
      expect(await db.ai.getConfig('default')).toBeNull();
      await db.ai.saveConfig(config);
      await db.ai.saveConfig({ ...config, enabled: false, temperature: null });
      expect(await db.ai.getConfig('default')).toEqual({
        ...config,
        enabled: false,
        temperature: null
      });
    });

    it('keeps values of every shape', async () => {
      for (const value of ['text', 0, false, ['a', 'b']]) {
        const stored = proposal({ value, status: 'rejected' });
        await db.ai.insertProposal(stored);
        expect(await db.ai.getProposal('default', stored.id)).toEqual(stored);
      }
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

    it('removes the proposals of a deleted record', async () => {
      const row = proposal();
      await db.ai.insertProposal(row);
      await db.entities.deleteEntity('default', first);
      expect(await db.ai.getProposal('default', row.id)).toBeNull();
    });
  });
}
