export type SupplierDb = {
  id: string;
  workspace_id: string;
  code: string;
  name: string;
  created_at: Date;
  updated_at: Date;
};

export type SupplierCountsDb = {
  supplier_id: string;
  product_count: number;
  user_count: number;
};

export type DataRequestStatus = 'open' | 'closed';

export type DataRequestDb = {
  id: string;
  workspace_id: string;
  supplier_id: string;
  name: string;
  instructions: string;
  /** YYYY-MM-DD. */
  due_date: string | null;
  attribute_ids: string[];
  locales: string[];
  status: DataRequestStatus;
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
};

/** A record asked for, and the change request holding what the supplier sent for it. */
export type DataRequestEntityDb = {
  request_id: string;
  entity_id: string;
  change_request_id: string | null;
};

export type SuppliersDatabase = {
  /** Of the workspace, by name. */
  listSuppliers(workspaceId: string): Promise<SupplierDb[]>;
  getSupplier(workspaceId: string, id: string): Promise<SupplierDb | null>;
  /** Throws a `unique` error for a code that is taken. */
  createSupplier(supplier: SupplierDb): Promise<void>;
  updateSupplier(supplier: SupplierDb): Promise<void>;
  /** Its people, products and data requests go with it. */
  deleteSupplier(workspaceId: string, id: string): Promise<void>;
  countsOf(supplierIds: readonly string[]): Promise<SupplierCountsDb[]>;

  listSupplierUserIds(supplierId: string): Promise<string[]>;
  /** The suppliers a user belongs to, in any workspace. */
  listSuppliersOfUser(userId: string): Promise<SupplierDb[]>;
  /** A person who already belongs is left as they are. */
  addSupplierUser(supplierId: string, userId: string, at: Date): Promise<void>;
  removeSupplierUser(supplierId: string, userId: string): Promise<void>;

  listSupplierProductIds(supplierId: string): Promise<string[]>;
  /** Of those given, the ones that belong to the supplier. */
  filterSupplierProducts(supplierId: string, entityIds: readonly string[]): Promise<string[]>;
  addSupplierProducts(supplierId: string, entityIds: readonly string[]): Promise<void>;
  removeSupplierProductsExcept(supplierId: string, keep: readonly string[]): Promise<void>;

  /** Of the supplier, newest first. */
  listDataRequests(supplierId: string): Promise<DataRequestDb[]>;
  listDataRequestsOf(supplierIds: readonly string[]): Promise<DataRequestDb[]>;
  getDataRequest(id: string): Promise<DataRequestDb | null>;
  /** Serializes submissions of this request within a transaction. */
  getDataRequestForUpdate(id: string): Promise<DataRequestDb | null>;
  createDataRequest(request: DataRequestDb, entityIds: readonly string[]): Promise<void>;
  updateDataRequest(request: DataRequestDb): Promise<void>;
  getDataRequestEntity(requestId: string, entityId: string): Promise<DataRequestEntityDb | null>;
  listDataRequestEntities(requestIds: readonly string[]): Promise<DataRequestEntityDb[]>;
  setDataRequestChange(requestId: string, entityId: string, changeRequestId: string): Promise<void>;
};
