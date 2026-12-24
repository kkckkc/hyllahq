import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AnomalyDb } from '../../domain/anomalies/db/anomaliesDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const now = new Date('2026-01-01T12:00:00.000Z');

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`anomalies (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let typeId: string;
    let entityId: string;
    let attributeId: string;

    beforeEach(async () => {
      ({ db, dispose } = await create());
      typeId = randomUUID();
      entityId = randomUUID();
      attributeId = randomUUID();
      await db.entities.createEntityType({
        id: typeId,
        workspace_id: 'default',
        code: 'product',
        label: 'Product',
        plugin: null,
        sort_order: 0,
        created_at: now,
        updated_at: now
      });
      const familyId = randomUUID();
      await db.entities.createFamily({
        id: familyId,
        workspace_id: 'default',
        entity_type_id: typeId,
        code: 'default',
        label: 'Default',
        is_default: true,
        sort_order: 0,
        created_at: now,
        updated_at: now
      });
      await db.entities.createEntity({
        id: entityId,
        workspace_id: 'default',
        entity_type_id: typeId,
        family_id: familyId,
        parent_id: null,
        variant_definition_id: null,
        axis_key: null,
        status: 'draft',
        created_at: now,
        updated_at: now
      });
      await db.attributes.createAttribute({
        id: attributeId,
        workspace_id: 'default',
        code: 'weight',
        label: 'Weight',
        description: '',
        type: 'number',
        config: {},
        scope_kind: 'global',
        scope_id: null,
        localizable: false,
        scopable: false,
        key_attribute: false,
        overridable: true,
        sources: null,
        sort_order: 0,
        archived: false,
        created_at: now,
        updated_at: now
      });
    });
    afterEach(() => dispose());

    const anomaly = (extra: Partial<AnomalyDb> = {}): AnomalyDb => ({
      id: 'finding',
      workspace_id: 'default',
      entity_id: entityId,
      attribute_id: attributeId,
      locale: '',
      catalog: '',
      channel: '',
      kind: 'outlier',
      currency: '',
      value: 900,
      value_hash: 'first',
      detail: { expected: 10, peers: 8 },
      related_attribute_id: null,
      detected_at: now,
      ...extra
    });

    const dismissal = {
      workspace_id: 'default',
      anomaly_id: 'finding',
      value_hash: 'first',
      entity_id: '',
      attribute_id: '',
      dismissed_by: null,
      dismissed_at: now
    };

    it('replaces and filters findings', async () => {
      await db.anomalies.replaceAll('default', [anomaly()]);
      expect(await db.anomalies.list('default', { dismissed: false })).toEqual([
        { ...anomaly(), entity_type_id: typeId }
      ]);
      for (const filter of [
        { kind: 'spelling_variant' as const },
        { entity_type_id: 'other' },
        { attribute_id: 'other' },
        { ids: ['other'] }
      ]) {
        expect(await db.anomalies.list('default', { dismissed: false, ...filter })).toEqual([]);
      }
      expect(
        await db.anomalies.list('default', { dismissed: false, ids: ['finding'] })
      ).toHaveLength(1);

      await db.anomalies.replaceAll('default', []);
      expect(await db.anomalies.list('default', { dismissed: false })).toEqual([]);
    });

    it('holds a dismissal for one value, across scans', async () => {
      await db.anomalies.replaceAll('default', [anomaly()]);
      const held = { ...dismissal, entity_id: entityId, attribute_id: attributeId };
      await db.anomalies.dismiss([held]);
      await db.anomalies.dismiss([held]);
      await db.anomalies.replaceAll('default', [anomaly()]);
      expect(await db.anomalies.list('default', { dismissed: false })).toEqual([]);
      expect(await db.anomalies.list('default', { dismissed: true })).toHaveLength(1);

      await db.anomalies.replaceAll('default', [anomaly({ value_hash: 'second' })]);
      expect(await db.anomalies.list('default', { dismissed: false })).toHaveLength(1);

      await db.anomalies.replaceAll('default', [anomaly()]);
      await db.anomalies.restore('default', ['finding']);
      expect(await db.anomalies.list('default', { dismissed: false })).toHaveLength(1);
    });

    it('removes the findings of a value', async () => {
      await db.anomalies.replaceAll('default', [anomaly()]);
      await db.anomalies.deleteForValue('default', entityId, 'other');
      expect(await db.anomalies.list('default', { dismissed: false })).toHaveLength(1);
      await db.anomalies.deleteForValue('default', entityId, attributeId);
      expect(await db.anomalies.list('default', { dismissed: false })).toEqual([]);
    });

    it('keeps what the AI check found apart from the statistical findings', async () => {
      const contradiction = anomaly({
        id: 'ai',
        kind: 'semantic_mismatch',
        detail: { reason: 'No', model: 'model-1', fix: { value: 9 } },
        related_attribute_id: 'material'
      });
      const check = { entity_id: entityId, content_hash: 'one' };
      const ids = async () =>
        (await db.anomalies.list('default', { dismissed: false })).map(row => row.id);

      await db.anomalies.saveAiChecks('default', [check], [contradiction], now);
      await db.anomalies.replaceAll('default', [anomaly()]);
      expect(await db.anomalies.list('default', { dismissed: false, ids: ['ai'] })).toEqual([
        { ...contradiction, entity_type_id: typeId }
      ]);
      expect(await ids()).toEqual(['ai', 'finding']);
      await db.anomalies.replaceAll('default', []);
      expect(await ids()).toEqual(['ai']);

      // Another value than the two compared leaves the finding and the check
      await db.anomalies.deleteForValue('default', entityId, 'other');
      expect(await db.anomalies.listAiChecks('default')).toEqual([check]);
      await db.anomalies.deleteForValue('default', entityId, 'material');
      expect(await ids()).toEqual([]);
      expect(await db.anomalies.listAiChecks('default')).toEqual([]);

      await db.anomalies.saveAiChecks('default', [check], [contradiction], now);
      await db.anomalies.saveAiChecks('default', [{ ...check, content_hash: 'two' }], [], now);
      expect(await ids()).toEqual([]);
      expect(await db.anomalies.listAiChecks('default')).toEqual([
        { ...check, content_hash: 'two' }
      ]);
      await db.anomalies.forgetAiChecks('default', [entityId]);
      expect(await db.anomalies.listAiChecks('default')).toEqual([]);
    });

    it('remembers the last scan and the requested run', async () => {
      expect(await db.anomalies.getScan('default')).toBeNull();
      await db.anomalies.setScanRun('default', 'run');
      expect(await db.anomalies.getScan('default')).toEqual({
        scanned_at: null,
        run_id: 'run',
        ai_waiting: null
      });
      await db.anomalies.setScanned('default', now);
      expect(await db.anomalies.getScan('default')).toEqual({
        scanned_at: now,
        run_id: 'run',
        ai_waiting: null
      });
      await db.anomalies.setAiWaiting('default', 3);
      expect((await db.anomalies.getScan('default'))?.ai_waiting).toBe(3);
    });
  });
}
