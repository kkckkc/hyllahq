import { mkdir } from 'node:fs/promises';
import type { StorageConfig } from '../config';
import type { FileStorage } from './fileStorage';
import { createFsStorage } from './fsStorage';
import { createMemoryStorage } from './memoryStorage';
import { createS3Storage } from './s3Storage';

/** Creates the configured storage; the fs directory is created up front so a bad path fails fast. */
export const createStorage = async (config: StorageConfig): Promise<FileStorage> => {
  if (config.driver === 'memory') return createMemoryStorage();
  if (config.driver === 's3') return createS3Storage(config);
  await mkdir(config.path, { recursive: true });
  return createFsStorage(config.path);
};
