import { SqliteDatabaseBase } from '../../../db/sqliteBase';
import type {
  DataRequestDb,
  DataRequestEntityDb,
  SupplierCountsDb,
  SupplierDb,
  SuppliersDatabase
} from './suppliersDatabase';

const toSupplier = (row: Record<string, unknown>): SupplierDb => ({
  ...(row as unknown as SupplierDb),
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

const toRequest = (row: Record<string, unknown>): DataRequestDb => ({
  ...(row as unknown as DataRequestDb),
  attribute_ids: JSON.parse(row['attribute_ids'] as string) as string[],
  locales: JSON.parse(row['locales'] as string) as string[],
  created_at: new Date(row['created_at'] as string),
  updated_at: new Date(row['updated_at'] as string)
});

const marks = (values: readonly unknown[]) => values.map(() => '?').join(', ');

/** Within SQLite's limit on parameters. */
const chunks = <T>(values: readonly T[], size = 500): T[][] => {
  const parts: T[][] = [];
  for (let at = 0; at < values.length; at += size) parts.push(values.slice(at, at + size));
  return parts;
};

export class SqliteSuppliersDatabase extends SqliteDatabaseBase implements SuppliersDatabase {
  async listSuppliers(workspaceId: string) {
    return this.all(
      'SELECT * FROM supplier WHERE workspace_id = ? ORDER BY name COLLATE NOCASE, id',
      [workspaceId],
      toSupplier
    );
  }

  async getSupplier(workspaceId: string, id: string) {
    return this.get(
      'SELECT * FROM supplier WHERE workspace_id = ? AND id = ?',
      [workspaceId, id],
      toSupplier
    );
  }

  async createSupplier(supplier: SupplierDb) {
    this.run(
      `INSERT INTO supplier (id, workspace_id, code, name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        supplier.id,
        supplier.workspace_id,
        supplier.code,
        supplier.name,
        supplier.created_at.toISOString(),
        supplier.updated_at.toISOString()
      ]
    );
  }

  async updateSupplier(supplier: SupplierDb) {
    this.run('UPDATE supplier SET name = ?, updated_at = ? WHERE workspace_id = ? AND id = ?', [
      supplier.name,
      supplier.updated_at.toISOString(),
      supplier.workspace_id,
      supplier.id
    ]);
  }

  async deleteSupplier(workspaceId: string, id: string) {
    this.run('DELETE FROM supplier WHERE workspace_id = ? AND id = ?', [workspaceId, id]);
  }

  async countsOf(supplierIds: readonly string[]) {
    const counts: SupplierCountsDb[] = [];
    for (const chunk of chunks(supplierIds)) {
      counts.push(
        ...this.all(
          `SELECT s.id AS supplier_id,
             (SELECT COUNT(*) FROM supplier_product p WHERE p.supplier_id = s.id) AS product_count,
             (SELECT COUNT(*) FROM supplier_user u WHERE u.supplier_id = s.id) AS user_count
           FROM supplier s WHERE s.id IN (${marks(chunk)})`,
          chunk,
          row => row as unknown as SupplierCountsDb
        )
      );
    }
    return counts;
  }

  async listSupplierUserIds(supplierId: string) {
    return this.all(
      'SELECT user_id FROM supplier_user WHERE supplier_id = ? ORDER BY created_at, user_id',
      [supplierId],
      row => row['user_id'] as string
    );
  }

  async listSuppliersOfUser(userId: string) {
    return this.all(
      `SELECT s.* FROM supplier s JOIN supplier_user u ON u.supplier_id = s.id
       WHERE u.user_id = ? ORDER BY s.name COLLATE NOCASE, s.id`,
      [userId],
      toSupplier
    );
  }

  async addSupplierUser(supplierId: string, userId: string, at: Date) {
    this.run(
      `INSERT INTO supplier_user (supplier_id, user_id, created_at) VALUES (?, ?, ?)
       ON CONFLICT (supplier_id, user_id) DO NOTHING`,
      [supplierId, userId, at.toISOString()]
    );
  }

  async removeSupplierUser(supplierId: string, userId: string) {
    this.run('DELETE FROM supplier_user WHERE supplier_id = ? AND user_id = ?', [
      supplierId,
      userId
    ]);
  }

  async listSupplierProductIds(supplierId: string) {
    return this.all(
      'SELECT entity_id FROM supplier_product WHERE supplier_id = ? ORDER BY entity_id',
      [supplierId],
      row => row['entity_id'] as string
    );
  }

  async filterSupplierProducts(supplierId: string, entityIds: readonly string[]) {
    const own: string[] = [];
    for (const chunk of chunks(entityIds)) {
      own.push(
        ...this.all(
          `SELECT entity_id FROM supplier_product
           WHERE supplier_id = ? AND entity_id IN (${marks(chunk)})`,
          [supplierId, ...chunk],
          row => row['entity_id'] as string
        )
      );
    }
    return own;
  }

  async addSupplierProducts(supplierId: string, entityIds: readonly string[]) {
    for (const entityId of entityIds) {
      this.run(
        `INSERT INTO supplier_product (supplier_id, entity_id) VALUES (?, ?)
         ON CONFLICT (supplier_id, entity_id) DO NOTHING`,
        [supplierId, entityId]
      );
    }
  }

  async removeSupplierProductsExcept(supplierId: string, keep: readonly string[]) {
    const kept = new Set(keep);
    const held = await this.listSupplierProductIds(supplierId);
    for (const entityId of held) {
      if (!kept.has(entityId)) {
        this.run('DELETE FROM supplier_product WHERE supplier_id = ? AND entity_id = ?', [
          supplierId,
          entityId
        ]);
      }
    }
  }

  async listDataRequests(supplierId: string) {
    return this.all(
      'SELECT * FROM data_request WHERE supplier_id = ? ORDER BY created_at DESC, id',
      [supplierId],
      toRequest
    );
  }

  async listDataRequestsOf(supplierIds: readonly string[]) {
    const requests: DataRequestDb[] = [];
    for (const chunk of chunks(supplierIds)) {
      requests.push(
        ...this.all(
          `SELECT * FROM data_request WHERE supplier_id IN (${marks(chunk)})
           ORDER BY created_at DESC, id`,
          chunk,
          toRequest
        )
      );
    }
    return requests;
  }

  async getDataRequest(id: string) {
    return this.get('SELECT * FROM data_request WHERE id = ?', [id], toRequest);
  }

  async getDataRequestForUpdate(id: string) {
    return this.getDataRequest(id);
  }

  async createDataRequest(request: DataRequestDb, entityIds: readonly string[]) {
    this.run(
      `INSERT INTO data_request (id, workspace_id, supplier_id, name, instructions, due_date,
         attribute_ids, locales, status, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        request.id,
        request.workspace_id,
        request.supplier_id,
        request.name,
        request.instructions,
        request.due_date,
        JSON.stringify(request.attribute_ids),
        JSON.stringify(request.locales),
        request.status,
        request.created_by,
        request.created_at.toISOString(),
        request.updated_at.toISOString()
      ]
    );
    for (const entityId of entityIds) {
      this.run('INSERT INTO data_request_entity (request_id, entity_id) VALUES (?, ?)', [
        request.id,
        entityId
      ]);
    }
  }

  async updateDataRequest(request: DataRequestDb) {
    this.run('UPDATE data_request SET status = ?, updated_at = ? WHERE id = ?', [
      request.status,
      request.updated_at.toISOString(),
      request.id
    ]);
  }

  async getDataRequestEntity(requestId: string, entityId: string) {
    return this.get(
      'SELECT * FROM data_request_entity WHERE request_id = ? AND entity_id = ?',
      [requestId, entityId],
      row => row as unknown as DataRequestEntityDb
    );
  }

  async listDataRequestEntities(requestIds: readonly string[]) {
    const entities: DataRequestEntityDb[] = [];
    for (const chunk of chunks(requestIds)) {
      entities.push(
        ...this.all(
          `SELECT * FROM data_request_entity WHERE request_id IN (${marks(chunk)})
           ORDER BY request_id, entity_id`,
          chunk,
          row => row as unknown as DataRequestEntityDb
        )
      );
    }
    return entities;
  }

  async setDataRequestChange(requestId: string, entityId: string, changeRequestId: string) {
    this.run(
      'UPDATE data_request_entity SET change_request_id = ? WHERE request_id = ? AND entity_id = ?',
      [changeRequestId, requestId, entityId]
    );
  }
}
