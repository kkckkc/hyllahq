import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { argon2PasswordHasher } from '../../auth/argon2PasswordHasher';
import { seededTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { seedDemoAttributes } from '../attributes/demoAttributes';
import { createAdminUser } from '../auth/createAdminUser';
import { liveSchedule } from '../liveDeliveries/liveDeliverySchedule';
import { seedDemoLocales } from '../locales/demoLocales';
import { seedDemoDeliveryTargets } from './demoDeliveryTargets';

let db: DatabaseAdapter;
let owner: string;

const createDatabase = seededTestDatabase(async seeded => {
  await seedDemoLocales(seeded);
  await seedDemoAttributes(seeded);
});

beforeEach(async () => {
  db = await createDatabase();
  const admin = await createAdminUser(db, argon2PasswordHasher, {
    username: 'admin',
    password: 'correct horse'
  });
  owner = admin!.id;
});

afterEach(() => db.core.close());

const allTargets = async () => [
  ...(await db.deliveries.listTargets('default', 'web')),
  ...(await db.deliveries.listTargets('default', 'print'))
];

describe('seedDemoDeliveryTargets', () => {
  it('adds targets for both channels that need no credentials', async () => {
    expect(await seedDemoDeliveryTargets(db, owner)).toBe(4);
    const targets = await allTargets();
    expect(
      targets
        .map(({ channel_code, name, method, enabled }) => [channel_code, name, method, enabled])
        .toSorted((a, b) => String(a[1]).localeCompare(String(b[1])))
    ).toEqual([
      ['web', 'Price list', 'local', true],
      ['web', 'Product download', 'file', true],
      ['web', 'Shop sync with photos', 'local', false],
      ['print', 'Swedish catalogue', 'file', true]
    ]);
    for (const target of targets) {
      expect(target).toMatchObject({ secret_encrypted: null, owner_user_id: owner });
    }
  });

  it('pauses the only one that is updated automatically', async () => {
    await seedDemoDeliveryTargets(db, owner);
    const automatic = [];
    for (const { id, name } of await allTargets()) {
      const live = await db.liveDeliveries.getDeliveryOfTarget(id);
      if (live === null) continue;
      const { enabled, recurrence } = await liveSchedule(db, live.id);
      automatic.push({ name, enabled, recurrence });
    }
    expect(automatic).toEqual([
      {
        name: 'Shop sync with photos',
        enabled: false,
        recurrence: { type: 'interval', minutes: 60 }
      }
    ]);
  });

  it('does nothing when there are targets', async () => {
    await seedDemoDeliveryTargets(db, owner);
    expect(await seedDemoDeliveryTargets(db, owner)).toBe(0);
    expect(await allTargets()).toHaveLength(4);
  });
});
