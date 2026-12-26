import { randomUUID } from 'node:crypto';
import { authorize, type Access } from '@hyllahq/api-types/permissions';
import {
  TASK_MAX_PRODUCTS,
  type TaskAssignee,
  type TaskDetail,
  type TaskSelection,
  type TaskStatus,
  type TaskSummary
} from '@hyllahq/api-types/tasksContract';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { DatabaseError } from '../../db/databaseError';
import { asksUnreadableLocale, reachedSearch } from '../entities/searchReach';
import { readTitles } from '../variants/variantTree';
import { toAccess, toGrant } from '../workspace/access';
import type { GrantDb } from '../workspace/db/workspaceDatabase';
import { valueReachesOf } from '../workspace/recordAccess';
import type { TaskDb, TaskListScope, TaskProductDb } from './db/tasksDatabase';

export type TaskActor = { userId: string; workspace: string; access: Access; grants: GrantDb[] };

type TaskScope = { ids: string[]; catalogs: ReadonlyMap<string, string[]> };

const notFound = () => new ORPCError('NOT_FOUND', { message: 'Task not found' });
const forbidden = () =>
  new ORPCError('FORBIDDEN', { message: 'You do not have access to do this' });
const unavailable = () =>
  new ORPCError('BAD_REQUEST', { message: 'This assignee cannot edit every product in the task' });

const canAdminister = ({ access }: TaskActor) =>
  authorize(access, 'members.manage') && authorize(access, 'data.edit');

const scopesOf = async (db: DatabaseAdapter, workspace: string, ids: string[]) =>
  new Map(
    [
      ...Map.groupBy(
        await db.catalogs.listEffectiveForEntities(workspace, ids),
        row => row.entity_id
      )
    ].map(([id, rows]) => [id, rows.map(row => row.catalog_code)])
  );

const covers = (access: Access, capability: 'data.view' | 'data.edit', scope: TaskScope) =>
  scope.ids.every(id => authorize(access, capability, { catalogs: scope.catalogs.get(id) ?? [] }));

const roleAccess = (grants: GrantDb[], role: string): Access => ({
  isAdmin: false,
  grants: grants.filter(grant => grant.role_id === role).map(toGrant)
});

const mayWork = (actor: TaskActor, task: TaskDb, scope: TaskScope) =>
  scope.ids.length > 0 &&
  (task.assignee_kind === 'user'
    ? task.assignee_id === actor.userId &&
      actor.grants.length > 0 &&
      covers(actor.access, 'data.edit', scope)
    : covers(roleAccess(actor.grants, task.assignee_id), 'data.edit', scope));

const requireEdit = (actor: TaskActor, scope: TaskScope) => {
  if (!covers(actor.access, 'data.view', scope)) {
    throw new ORPCError('NOT_FOUND', { message: 'Some selected products are unavailable' });
  }
  if (!covers(actor.access, 'data.edit', scope)) throw forbidden();
};

const resolveProducts = async (
  db: DatabaseAdapter,
  actor: TaskActor,
  selection: TaskSelection
): Promise<TaskScope> => {
  const { workspace, access } = actor;
  const { entity_type_id, ids, record_filter } = selection;
  if (!(await db.entities.getEntityType(workspace, entity_type_id))) {
    throw new ORPCError('NOT_FOUND', { message: 'Entity type not found' });
  }
  let selected: string[];
  if (ids !== undefined) {
    selected = [...new Set(ids)].sort();
    const records = await db.entities.getEntities(workspace, selected);
    if (
      records.length !== selected.length ||
      records.some(record => record.entity_type_id !== entity_type_id || record.parent_id !== null)
    ) {
      throw new ORPCError('NOT_FOUND', { message: 'Some selected products are unavailable' });
    }
  } else {
    const search = { record_filter, entity_type_id };
    if (asksUnreadableLocale(access, search)) throw forbidden();
    selected = await db.entities.searchEntityIds(
      workspace,
      await reachedSearch(db, access, workspace, search)
    );
  }

  if (selected.length === 0)
    throw new ORPCError('BAD_REQUEST', { message: 'No products are selected' });
  if (selected.length > TASK_MAX_PRODUCTS) {
    throw new ORPCError('BAD_REQUEST', {
      message: `At most ${TASK_MAX_PRODUCTS} products can be assigned to a task`
    });
  }
  const scope = { ids: selected, catalogs: await scopesOf(db, workspace, selected) };
  requireEdit(actor, scope);
  return scope;
};

const memberGrants = async (db: DatabaseAdapter, workspace: string) =>
  Map.groupBy(await db.workspaces.listMemberGrants(workspace), grant => grant.user_id);

const eligibleAssignees = async (db: DatabaseAdapter, workspace: string, scope: TaskScope) => {
  const [members, users, roles] = await Promise.all([
    memberGrants(db, workspace),
    db.auth.listUsers(),
    db.workspaces.listRoles(workspace)
  ]);
  const people = [];
  const eligibleRoles = new Set<string>();
  for (const user of users) {
    const grants = members.get(user.id);
    if (!user.is_active || user.kind !== 'person' || !grants) continue;
    if (covers(toAccess(user, grants), 'data.edit', scope)) {
      people.push({ kind: 'user' as const, id: user.id, name: user.display_name });
    }
    for (const role of new Set(grants.map(grant => grant.role_id))) {
      if (covers(roleAccess(grants, role), 'data.edit', scope)) eligibleRoles.add(role);
    }
  }
  return [
    ...people.toSorted((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
    ...roles
      .filter(role => eligibleRoles.has(role.id))
      .map(role => ({ kind: 'role' as const, id: role.id, name: role.label }))
      .toSorted((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  ];
};

const requireAssignee = async (
  db: DatabaseAdapter,
  workspace: string,
  assignee: TaskAssignee,
  scope: TaskScope
) => {
  const options = await eligibleAssignees(db, workspace, scope);
  if (!options.some(option => option.id === assignee.id && option.kind === assignee.kind)) {
    throw unavailable();
  }
};

const completed = (products: TaskProductDb[]) =>
  products.filter(product => product.done_at !== null).length;

const statusOf = (task: TaskDb, total: number, done: number): TaskStatus => {
  if (task.cancelled_at !== null) return 'cancelled';
  if (total === 0) return 'empty';
  return done === total ? 'completed' : 'open';
};

const presenter = (db: DatabaseAdapter, workspace: string) => {
  const people = new Map<string, Promise<string | null>>();
  const userName = (id: string) => {
    const name = people.get(id) ?? db.auth.getUser(id).then(user => user?.display_name ?? null);
    people.set(id, name);
    return name;
  };
  const roles = new Map<string, Promise<string | null>>();
  const roleName = (id: string) => {
    const name =
      roles.get(id) ?? db.workspaces.getRole(workspace, id).then(role => role?.label ?? null);
    roles.set(id, name);
    return name;
  };
  const person = async (id: string | null) => {
    const name = id === null ? null : await userName(id);
    return id !== null && name !== null ? { id, name } : null;
  };
  const summary = async (task: TaskDb, products: TaskProductDb[]): Promise<TaskSummary> => {
    const done = completed(products);
    const total = products.length;
    return {
      id: task.id,
      title: task.title,
      creator: await person(task.creator_id),
      assignee: {
        kind: task.assignee_kind,
        id: task.assignee_id,
        name: await (task.assignee_kind === 'user'
          ? userName(task.assignee_id)
          : roleName(task.assignee_id))
      },
      status: statusOf(task, total, done),
      done,
      total,
      updated_at: task.updated_at.toISOString()
    };
  };
  return { summary, person };
};

type TaskRow = { task: TaskDb; products: TaskProductDb[]; scope: TaskScope };

const manages = (actor: TaskActor, { task, scope }: TaskRow) =>
  canAdminister(actor) ||
  (task.creator_id === actor.userId && covers(actor.access, 'data.edit', scope));

const load = async (
  db: DatabaseAdapter,
  actor: TaskActor,
  id: string,
  lock = false
): Promise<TaskRow> => {
  const { workspace } = actor;
  const task = await db.tasks.getTask(workspace, id, lock);
  if (task === null) throw notFound();
  const products = await db.tasks.listProducts(workspace, [id]);
  const ids = products.map(product => product.entity_id);
  const scope = { ids, catalogs: await scopesOf(db, workspace, ids) };
  if (
    !covers(actor.access, 'data.view', scope) ||
    (!canAdminister(actor) && task.creator_id !== actor.userId && !mayWork(actor, task, scope))
  )
    throw notFound();
  return { task, products, scope };
};

const requireOpenManager = (actor: TaskActor, row: TaskRow) => {
  if (!manages(actor, row)) throw forbidden();
  if (statusOf(row.task, row.products.length, completed(row.products)) !== 'open') {
    throw new ORPCError('CONFLICT', { message: 'This task is no longer open' });
  }
};

const detail = async (db: DatabaseAdapter, actor: TaskActor, row: TaskRow): Promise<TaskDetail> => {
  const { workspace, access } = actor;
  const { task, products, scope } = row;
  const { summary, person } = presenter(db, workspace);
  const reaches = await valueReachesOf(db, access, workspace, scope.ids);
  const [titles, entities] = await Promise.all([
    readTitles(db, workspace, scope.ids, reaches),
    db.entities.getEntities(workspace, scope.ids)
  ]);
  const types = new Map(entities.map(record => [record.id, record.entity_type_id]));
  const live = products.flatMap(product => {
    const type = types.get(product.entity_id);
    return type === undefined ? [] : [{ product, type }];
  });
  const shown = await summary(
    task,
    live.map(({ product }) => product)
  );
  return {
    ...shown,
    instructions: task.instructions,
    can_manage: shown.status === 'open' && manages(actor, row),
    can_work: shown.total > 0 && task.cancelled_at === null && mayWork(actor, task, scope),
    products: await Promise.all(
      live.map(async ({ product, type }) => ({
        id: product.entity_id,
        entity_type_id: type,
        title: titles.get(product.entity_id) ?? product.entity_id,
        done_at: product.done_at?.toISOString() ?? null,
        done_by: await person(product.done_by)
      }))
    )
  };
};

export const listTasks = async (
  db: DatabaseAdapter,
  actor: TaskActor,
  input: { view: TaskListScope['view']; status: TaskStatus; offset: number; limit: number }
) => {
  const { workspace, userId } = actor;
  const view = input.view;
  if (view === 'all' && !canAdminister(actor)) throw forbidden();
  const tasks = await db.tasks.list(
    workspace,
    view === 'assigned'
      ? { view, userId, roleIds: actor.grants.map(grant => grant.role_id) }
      : { view, userId }
  );
  const products = await db.tasks.listProducts(
    workspace,
    tasks.map(task => task.id)
  );
  const byTask = Map.groupBy(products, product => product.task_id);
  const catalogs = await scopesOf(db, workspace, [
    ...new Set(products.map(product => product.entity_id))
  ]);
  const shown = tasks.filter(task => {
    const rows = byTask.get(task.id) ?? [];
    if (statusOf(task, rows.length, completed(rows)) !== input.status) return false;
    const scope = { ids: rows.map(row => row.entity_id), catalogs };
    return (
      covers(actor.access, 'data.view', scope) &&
      (view !== 'assigned' || mayWork(actor, task, scope))
    );
  });
  const { summary } = presenter(db, workspace);
  const page = shown.slice(input.offset, input.offset + input.limit);
  return {
    items: await Promise.all(page.map(task => summary(task, byTask.get(task.id) ?? []))),
    total: shown.length
  };
};

export const taskAssignees = async (
  db: DatabaseAdapter,
  actor: TaskActor,
  input: ({ selection: TaskSelection } | { id: string }) & { query: string; limit: number }
) => {
  let scope: TaskScope;
  if ('selection' in input) {
    scope = await resolveProducts(db, actor, input.selection);
  } else {
    const row = await load(db, actor, input.id);
    requireOpenManager(actor, row);
    scope = row.scope;
  }
  const needle = input.query.toLocaleLowerCase();
  const matches = (await eligibleAssignees(db, actor.workspace, scope)).filter(option =>
    option.name.toLocaleLowerCase().includes(needle)
  );
  return {
    items: matches.slice(0, input.limit),
    total: scope.ids.length,
    has_more: matches.length > input.limit
  };
};

export const createTask = async (
  db: DatabaseAdapter,
  actor: TaskActor,
  input: { selection: TaskSelection; title: string; instructions: string; assignee: TaskAssignee }
) => {
  const scope = await resolveProducts(db, actor, input.selection);
  await requireAssignee(db, actor.workspace, input.assignee, scope);
  const task: TaskDb = {
    id: randomUUID(),
    workspace_id: actor.workspace,
    title: input.title,
    instructions: input.instructions,
    creator_id: actor.userId,
    assignee_kind: input.assignee.kind,
    assignee_id: input.assignee.id,
    cancelled_at: null,
    updated_at: new Date()
  };
  try {
    await db.tasks.insert(task, scope.ids);
  } catch (error) {
    if (error instanceof DatabaseError && error.code === 'foreign') {
      throw new ORPCError('CONFLICT', {
        message: 'The selected products changed. Reload the catalog and try again.'
      });
    }
    throw error;
  }
  return detail(db, actor, await load(db, actor, task.id));
};

export const getTask = async (db: DatabaseAdapter, actor: TaskActor, id: string) =>
  detail(db, actor, await load(db, actor, id));

export const updateTask = async (
  db: DatabaseAdapter,
  actor: TaskActor,
  input: { id: string } & ({ action: 'cancel' } | { action: 'reassign'; assignee: TaskAssignee })
) => {
  const row = await load(db, actor, input.id, true);
  requireOpenManager(actor, row);
  const now = new Date();
  const task = { ...row.task, updated_at: now };
  if (input.action === 'cancel') {
    task.cancelled_at = now;
  } else {
    await requireAssignee(db, actor.workspace, input.assignee, row.scope);
    task.assignee_id = input.assignee.id;
    task.assignee_kind = input.assignee.kind;
  }
  await db.tasks.update(task);
  return detail(db, actor, { ...row, task });
};

export const setTaskProductDone = async (
  db: DatabaseAdapter,
  actor: TaskActor,
  { id, entityId, done }: { id: string; entityId: string; done: boolean }
) => {
  const row = await load(db, actor, id, true);
  if (!mayWork(actor, row.task, row.scope)) throw forbidden();
  if (row.task.cancelled_at !== null) {
    throw new ORPCError('CONFLICT', { message: 'This task is cancelled' });
  }
  const product = row.products.find(product => product.entity_id === entityId);
  if (!product) throw new ORPCError('NOT_FOUND', { message: 'Product not found in this task' });
  if ((product.done_at !== null) !== done) {
    const now = new Date();
    product.done_at = done ? now : null;
    product.done_by = done ? actor.userId : null;
    if (!(await db.tasks.setDone(actor.workspace, product))) {
      throw new ORPCError('NOT_FOUND', { message: 'Product not found in this task' });
    }
    row.task.updated_at = now;
    await db.tasks.update(row.task);
  }
  return detail(db, actor, row);
};
