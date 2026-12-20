import { normalizePostgresError, PostgresDatabaseBase } from '../../../db/postgresBase';
import type {
  DataRequestDb,
  DataRequestEntityDb,
  SupplierCountsDb,
  SupplierDb,
  SuppliersDatabase
} from './suppliersDatabase';

type RequestRow = Omit<DataRequestDb, 'attribute_ids' | 'locales'> & {
  attribute_ids: string;
  locales: string;
};

const toRequest = (row: RequestRow): DataRequestDb => ({
  ...row,
  attribute_ids: JSON.parse(row.attribute_ids) as string[],
  locales: JSON.parse(row.locales) as string[]
});

export class PostgresSuppliersDatabase extends PostgresDatabaseBase implements SuppliersDatabase {
  async listSuppliers(workspaceId: string) {
    return [
      ...(await this.sql<SupplierDb[]>`
        SELECT * FROM supplier WHERE workspace_id = ${workspaceId}
        ORDER BY lower(name), id
      `.catch(normalizePostgresError))
    ];
  }

  async getSupplier(workspaceId: string, id: string) {
    const rows = await this.sql<SupplierDb[]>`
      SELECT * FROM supplier WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async createSupplier(supplier: SupplierDb) {
    await this.sql`INSERT INTO supplier ${this.sql({ ...supplier })}`.catch(normalizePostgresError);
  }

  async updateSupplier(supplier: SupplierDb) {
    await this.sql`
      UPDATE supplier SET name = ${supplier.name}, updated_at = ${supplier.updated_at}
      WHERE workspace_id = ${supplier.workspace_id} AND id = ${supplier.id}
    `.catch(normalizePostgresError);
  }

  async deleteSupplier(workspaceId: string, id: string) {
    await this.sql`
      DELETE FROM supplier WHERE workspace_id = ${workspaceId} AND id = ${id}
    `.catch(normalizePostgresError);
  }

  async countsOf(supplierIds: readonly string[]) {
    if (supplierIds.length === 0) return [];
    return [
      ...(await this.sql<SupplierCountsDb[]>`
        SELECT s.id AS supplier_id,
          (SELECT COUNT(*)::int FROM supplier_product p WHERE p.supplier_id = s.id) AS product_count,
          (SELECT COUNT(*)::int FROM supplier_user u WHERE u.supplier_id = s.id) AS user_count
        FROM supplier s WHERE s.id = ANY (${[...supplierIds]}::text[])
      `.catch(normalizePostgresError))
    ];
  }

  async listSupplierUserIds(supplierId: string) {
    const rows = await this.sql<{ user_id: string }[]>`
      SELECT user_id FROM supplier_user WHERE supplier_id = ${supplierId}
      ORDER BY created_at, user_id
    `.catch(normalizePostgresError);
    return rows.map(row => row.user_id);
  }

  async listSuppliersOfUser(userId: string) {
    return [
      ...(await this.sql<SupplierDb[]>`
        SELECT s.* FROM supplier s JOIN supplier_user u ON u.supplier_id = s.id
        WHERE u.user_id = ${userId} ORDER BY lower(s.name), s.id
      `.catch(normalizePostgresError))
    ];
  }

  async addSupplierUser(supplierId: string, userId: string, at: Date) {
    await this.sql`
      INSERT INTO supplier_user (supplier_id, user_id, created_at)
      VALUES (${supplierId}, ${userId}, ${at})
      ON CONFLICT (supplier_id, user_id) DO NOTHING
    `.catch(normalizePostgresError);
  }

  async removeSupplierUser(supplierId: string, userId: string) {
    await this.sql`
      DELETE FROM supplier_user WHERE supplier_id = ${supplierId} AND user_id = ${userId}
    `.catch(normalizePostgresError);
  }

  async listSupplierProductIds(supplierId: string) {
    const rows = await this.sql<{ entity_id: string }[]>`
      SELECT entity_id FROM supplier_product WHERE supplier_id = ${supplierId} ORDER BY entity_id
    `.catch(normalizePostgresError);
    return rows.map(row => row.entity_id);
  }

  async filterSupplierProducts(supplierId: string, entityIds: readonly string[]) {
    if (entityIds.length === 0) return [];
    const rows = await this.sql<{ entity_id: string }[]>`
      SELECT entity_id FROM supplier_product
      WHERE supplier_id = ${supplierId} AND entity_id = ANY (${[...entityIds]}::text[])
    `.catch(normalizePostgresError);
    return rows.map(row => row.entity_id);
  }

  async addSupplierProducts(supplierId: string, entityIds: readonly string[]) {
    if (entityIds.length === 0) return;
    await this.sql`
      INSERT INTO supplier_product ${this.sql(
        entityIds.map(entityId => ({ supplier_id: supplierId, entity_id: entityId }))
      )}
      ON CONFLICT (supplier_id, entity_id) DO NOTHING
    `.catch(normalizePostgresError);
  }

  async removeSupplierProductsExcept(supplierId: string, keep: readonly string[]) {
    await this.sql`
      DELETE FROM supplier_product
      WHERE supplier_id = ${supplierId} AND NOT (entity_id = ANY (${[...keep]}::text[]))
    `.catch(normalizePostgresError);
  }

  async listDataRequests(supplierId: string) {
    const rows = await this.sql<RequestRow[]>`
      SELECT * FROM data_request WHERE supplier_id = ${supplierId} ORDER BY created_at DESC, id
    `.catch(normalizePostgresError);
    return rows.map(toRequest);
  }

  async listDataRequestsOf(supplierIds: readonly string[]) {
    if (supplierIds.length === 0) return [];
    const rows = await this.sql<RequestRow[]>`
      SELECT * FROM data_request WHERE supplier_id = ANY (${[...supplierIds]}::text[])
      ORDER BY created_at DESC, id
    `.catch(normalizePostgresError);
    return rows.map(toRequest);
  }

  async getDataRequest(id: string) {
    const rows = await this.sql<RequestRow[]>`
      SELECT * FROM data_request WHERE id = ${id}
    `.catch(normalizePostgresError);
    return rows[0] ? toRequest(rows[0]) : null;
  }

  async getDataRequestForUpdate(id: string) {
    const rows = await this.sql<RequestRow[]>`
      SELECT * FROM data_request WHERE id = ${id} FOR UPDATE
    `.catch(normalizePostgresError);
    return rows[0] ? toRequest(rows[0]) : null;
  }

  async createDataRequest(request: DataRequestDb, entityIds: readonly string[]) {
    await this.sql`
      INSERT INTO data_request ${this.sql({
        ...request,
        attribute_ids: JSON.stringify(request.attribute_ids),
        locales: JSON.stringify(request.locales)
      })}
    `.catch(normalizePostgresError);
    if (entityIds.length === 0) return;
    await this.sql`
      INSERT INTO data_request_entity ${this.sql(
        entityIds.map(entityId => ({ request_id: request.id, entity_id: entityId }))
      )}
    `.catch(normalizePostgresError);
  }

  async updateDataRequest(request: DataRequestDb) {
    await this.sql`
      UPDATE data_request SET status = ${request.status}, updated_at = ${request.updated_at}
      WHERE id = ${request.id}
    `.catch(normalizePostgresError);
  }

  async getDataRequestEntity(requestId: string, entityId: string) {
    const rows = await this.sql<DataRequestEntityDb[]>`
      SELECT * FROM data_request_entity WHERE request_id = ${requestId} AND entity_id = ${entityId}
    `.catch(normalizePostgresError);
    return rows[0] ?? null;
  }

  async listDataRequestEntities(requestIds: readonly string[]) {
    if (requestIds.length === 0) return [];
    return [
      ...(await this.sql<DataRequestEntityDb[]>`
        SELECT * FROM data_request_entity WHERE request_id = ANY (${[...requestIds]}::text[])
        ORDER BY request_id, entity_id
      `.catch(normalizePostgresError))
    ];
  }

  async setDataRequestChange(requestId: string, entityId: string, changeRequestId: string) {
    await this.sql`
      UPDATE data_request_entity SET change_request_id = ${changeRequestId}
      WHERE request_id = ${requestId} AND entity_id = ${entityId}
    `.catch(normalizePostgresError);
  }
}
