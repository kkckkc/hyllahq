import { tasksContract } from '@hyllahq/api-types/tasksContract';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { toAccess } from '../workspace/access';
import {
  createTask,
  getTask,
  listTasks,
  setTaskProductDone,
  taskAssignees,
  type TaskActor,
  updateTask
} from './taskService';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(tasksContract).$context<Context>().use(enforceAccess);

const actorOf = async (
  db: DatabaseAdapter,
  event: AuthenticatedEvent,
  workspace: string
): Promise<TaskActor> => {
  const user = event.context.user;
  const grants = await db.workspaces.listUserGrants(user.id, workspace);
  return { userId: user.id, workspace, grants, access: toAccess(user, grants) };
};

const router = base.router({
  tasks: {
    list: base.tasks.list.handler(({ context: { db, event }, input }) =>
      db.core.readSnapshot(async tx =>
        listTasks(tx, await actorOf(tx, event, input.workspace), input)
      )
    ),
    get: base.tasks.get.handler(({ context: { db, event }, input }) =>
      db.core.readSnapshot(async tx =>
        getTask(tx, await actorOf(tx, event, input.workspace), input.id)
      )
    ),
    assignees: base.tasks.assignees.handler(({ context: { db, event }, input }) =>
      db.core.readSnapshot(async tx =>
        taskAssignees(tx, await actorOf(tx, event, input.workspace), input)
      )
    ),
    create: base.tasks.create.handler(({ context: { db, event }, input }) =>
      db.core.transaction(async tx =>
        createTask(tx, await actorOf(tx, event, input.workspace), input)
      )
    ),
    update: base.tasks.update.handler(({ context: { db, event }, input }) =>
      db.core.transaction(async tx =>
        updateTask(tx, await actorOf(tx, event, input.workspace), input)
      )
    ),
    setDone: base.tasks.setDone.handler(({ context: { db, event }, input }) =>
      db.core.transaction(async tx =>
        setTaskProductDone(tx, await actorOf(tx, event, input.workspace), input)
      )
    )
  }
});

export const createTasksHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
