import { mkdir } from 'node:fs/promises';
import type { StorageConfig } from '../config';
import type { FileStorage } from './fileStorage';
import { createFsStorage } from './fsStorage';
import { createMemoryStorage } from './memoryStorage';

/** Creates the configured storage; the fs directory is created up front so a bad path fails fast. */
export const createStorage = async (config: StorageConfig): Promise<FileStorage> => {
  if (config.driver === 'memory') return createMemoryStorage();
  await mkdir(config.path, { recursive: true });
  return createFsStorage(config.path);
};
