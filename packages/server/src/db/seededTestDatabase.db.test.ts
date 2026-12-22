import { expect, it, vi } from 'vitest';
import { createTestDatabase, seededTestDatabase } from './contract-tests/createTestDatabase';
import type { DatabaseAdapter } from './database';

it('restores a seeded fixture between uses and keeps other fixtures isolated', async () => {
  const seed = vi.fn(async (db: DatabaseAdapter) => {
    await db.workspaces.createWorkspace({ id: 'fixture', name: 'Fixture', created_at: new Date() });
  });
  const createFixture = seededTestDatabase(seed);
  const first = await createFixture();
  try {
    await first.workspaces.updateWorkspace('fixture', { environment: 'demo' });
    await first.workspaces.createWorkspace({ id: 'extra', name: 'Extra', created_at: new Date() });
  } finally {
    await first.core.close();
  }

  const plain = await createTestDatabase();
  try {
    expect(await plain.workspaces.getWorkspace('fixture')).toBeNull();
    expect(await plain.workspaces.getWorkspace('extra')).toBeNull();
  } finally {
    await plain.core.close();
  }

  const createOtherFixture = seededTestDatabase(async db => {
    await db.workspaces.createWorkspace({ id: 'other', name: 'Other', created_at: new Date() });
  });
  const other = await createOtherFixture();
  try {
    expect(await other.workspaces.getWorkspace('fixture')).toBeNull();
    expect(await other.workspaces.getWorkspace('other')).not.toBeNull();
  } finally {
    await other.core.close();
  }

  const restored = await createFixture();
  try {
    expect(seed).toHaveBeenCalledTimes(1);
    expect(await restored.workspaces.getWorkspace('fixture')).toMatchObject({ environment: null });
    expect(await restored.workspaces.getWorkspace('extra')).toBeNull();
    expect(await restored.workspaces.getWorkspace('other')).toBeNull();
  } finally {
    await restored.core.close();
  }
});
