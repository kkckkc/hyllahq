import type { TestProject } from 'vitest/node';
import { drivers, startServer } from './runningServer';

declare module 'vitest' {
  export interface ProvidedContext {
    serverUrls: Record<string, string>;
  }
}

/** Starts one server per driver, in parallel, for all test files. */
export default async (project: TestProject) => {
  const active = drivers.filter(({ skip }) => !skip);
  const servers = await Promise.all(
    active.map(async ({ driver }) => ({ driver, ...(await startServer(driver)) }))
  );
  project.provide(
    'serverUrls',
    Object.fromEntries(servers.map(({ driver, url }) => [driver, url]))
  );
  return async () => {
    await Promise.all(servers.map(({ stop }) => stop()));
  };
};
