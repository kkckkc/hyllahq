import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DataRequestDb, SupplierDb } from '../../domain/suppliers/db/suppliersDatabase';
import type { DatabaseAdapter } from '../database';
import { databases } from './databases';

const now = new Date(Date.UTC(2026, 0, 1, 12));

for (const { driver, create, skip } of databases) {
  describe.skipIf(skip)(`suppliers repository (${driver})`, () => {
    let db: DatabaseAdapter;
    let dispose: () => Promise<void>;
    let typeId: string;
    let familyId: string;
    let first: string;
    let second: string;
    let userId: string;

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
        created_at: now,
        updated_at: now
      });
      return id;
    };

    const supplier = (overrides: Partial<SupplierDb> = {}): SupplierDb => ({
      id: randomUUID(),
      workspace_id: 'default',
      code: `acme-${randomUUID().slice(0, 8)}`,
      name: 'Acme',
      created_at: now,
      updated_at: now,
      ...overrides
    });

    const dataRequest = (supplierId: string): DataRequestDb => ({
      id: randomUUID(),
      workspace_id: 'default',
      supplier_id: supplierId,
      name: 'Spring range',
      instructions: 'Fill in all',
      due_date: '2027-03-01',
      attribute_ids: ['a', 'b'],
      locales: ['en', 'sv'],
      status: 'open',
      created_by: null,
      created_at: now,
      updated_at: now
    });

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
        created_at: now,
        updated_at: now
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
        created_at: now,
        updated_at: now
      });
      first = await record();
      second = await record();
      userId = randomUUID();
      await db.auth.createUser({
        id: userId,
        username: 'person',
        email: null,
        display_name: 'Person',
        auth_provider: 'local',
        password_hash: null,
        is_active: true,
        is_admin: false,
        created_at: now,
        updated_at: now
      });
    });

    afterEach(() => dispose());

    it('keeps suppliers by workspace, with a code of their own', async () => {
      const kept = supplier({ code: 'acme', name: 'Zed' });
      await db.suppliers.createSupplier(kept);
      await db.suppliers.createSupplier(supplier({ name: 'Alpha' }));
      expect((await db.suppliers.listSuppliers('default')).map(s => s.name)).toEqual([
        'Alpha',
        'Zed'
      ]);
      expect(await db.suppliers.getSupplier('default', kept.id)).toEqual(kept);
      expect(await db.suppliers.getSupplier('other', kept.id)).toBeNull();
      await expect(db.suppliers.createSupplier(supplier({ code: 'acme' }))).rejects.toMatchObject({
        code: 'unique'
      });

      await db.suppliers.updateSupplier({ ...kept, name: 'Renamed', updated_at: now });
      expect((await db.suppliers.getSupplier('default', kept.id))?.name).toBe('Renamed');
      await db.suppliers.deleteSupplier('default', kept.id);
      expect(await db.suppliers.getSupplier('default', kept.id)).toBeNull();
    });

    it('holds the people and records of a supplier and takes them along when it goes', async () => {
      const held = supplier();
      await db.suppliers.createSupplier(held);
      await db.suppliers.addSupplierUser(held.id, userId, now);
      await db.suppliers.addSupplierUser(held.id, userId, now);
      expect(await db.suppliers.listSupplierUserIds(held.id)).toEqual([userId]);
      expect((await db.suppliers.listSuppliersOfUser(userId)).map(s => s.id)).toEqual([held.id]);

      await db.suppliers.addSupplierProducts(held.id, [first, second]);
      await db.suppliers.addSupplierProducts(held.id, [first]);
      expect(await db.suppliers.countsOf([held.id])).toEqual([
        { supplier_id: held.id, product_count: 2, user_count: 1 }
      ]);
      expect(await db.suppliers.filterSupplierProducts(held.id, [first, 'nope'])).toEqual([first]);
      await db.suppliers.removeSupplierProductsExcept(held.id, [second]);
      expect(await db.suppliers.listSupplierProductIds(held.id)).toEqual([second]);

      await db.suppliers.removeSupplierUser(held.id, userId);
      expect(await db.suppliers.listSuppliersOfUser(userId)).toEqual([]);

      await db.suppliers.addSupplierUser(held.id, userId, now);
      await db.suppliers.deleteSupplier('default', held.id);
      expect(await db.suppliers.listSuppliersOfUser(userId)).toEqual([]);
      expect(await db.suppliers.listSupplierProductIds(held.id)).toEqual([]);
    });

    it('keeps the data requests of a supplier with the records asked for', async () => {
      const held = supplier();
      await db.suppliers.createSupplier(held);
      const asked = dataRequest(held.id);
      await db.suppliers.createDataRequest(asked, [first, second]);
      expect(await db.suppliers.getDataRequest(asked.id)).toEqual(asked);
      expect(
        await db.core.transaction(tx => tx.suppliers.getDataRequestForUpdate(asked.id))
      ).toEqual(asked);
      expect(await db.suppliers.getDataRequestEntity(asked.id, first)).toEqual({
        request_id: asked.id,
        entity_id: first,
        change_request_id: null
      });
      expect(await db.suppliers.getDataRequestEntity(asked.id, 'missing')).toBeNull();
      expect(await db.suppliers.listDataRequests(held.id)).toEqual([asked]);
      expect(await db.suppliers.listDataRequestsOf([held.id])).toEqual([asked]);
      expect(await db.suppliers.listDataRequestsOf([])).toEqual([]);
      expect(
        (await db.suppliers.listDataRequestEntities([asked.id])).map(e => e.change_request_id)
      ).toEqual([null, null]);

      await db.suppliers.updateDataRequest({ ...asked, status: 'closed', updated_at: now });
      expect((await db.suppliers.getDataRequest(asked.id))?.status).toBe('closed');

      await db.suppliers.deleteSupplier('default', held.id);
      expect(await db.suppliers.getDataRequest(asked.id)).toBeNull();
      expect(await db.suppliers.listDataRequestEntities([asked.id])).toEqual([]);
    });

    it('keeps invites to suppliers apart from those to members', async () => {
      const held = supplier();
      await db.suppliers.createSupplier(held);
      const invite = (supplierId: string | null) => ({
        id: randomUUID(),
        workspace_id: 'default',
        email: `${randomUUID().slice(0, 6)}@example.com`,
        roles: [],
        scoped_roles: [],
        token_hash: null,
        status: 'pending' as const,
        invited_by: userId,
        created_at: now,
        expires_at: new Date(now.getTime() + 60_000),
        sent_at: null,
        send_failed: false,
        supplier_id: supplierId
      });
      const toSupplier = invite(held.id);
      const toMember = invite(null);
      await db.auth.createInvite(toSupplier);
      await db.auth.createInvite(toMember);
      expect((await db.auth.listOpenInvites('default')).map(i => i.id)).toEqual([toMember.id]);
      expect((await db.auth.listSupplierInvites(held.id)).map(i => i.id)).toEqual([toSupplier.id]);
    });
  });
}
