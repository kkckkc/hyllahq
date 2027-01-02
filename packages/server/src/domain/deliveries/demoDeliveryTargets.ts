import { randomUUID } from 'node:crypto';
import { DEFAULT_ASSETS_FOLDER } from '@hyllahq/api-types/deliveriesContract';
import type { DatabaseAdapter } from '../../db/database';
import { saveLiveSchedule, setLiveEnabled } from '../liveDeliveries/liveDeliverySchedule';
import { reachAtStart } from '../transfers/runAuthority';
import { currentAccess } from '../workspace/currentAccess';
import type { DeliveryTargetDb } from './db/deliveriesDatabase';
import { normalizeConfig } from './deliveryConfig';

type DemoTarget = Pick<DeliveryTargetDb, 'channel_code' | 'name' | 'method' | 'format' | 'locale'> &
  Partial<
    Pick<DeliveryTargetDb, 'config' | 'send' | 'assets' | 'output_template' | 'validation_rules'>
  > & {
    /** Gets an hourly schedule, which starts paused along with the target. */
    hourly?: boolean;
  };

/** The demo channels name no fields, so that each goes by the id of its attribute. */
const demoTargets = (attribute: (code: string) => string): DemoTarget[] => {
  const field = (code: string) => ({ type: 'field' as const, field: attribute(code) });
  const inText = (code: string) => `{"${attribute(code)}"}`;
  return [
    {
      channel_code: 'web',
      name: 'Product download',
      method: 'file',
      format: 'json',
      locale: 'en'
    },
    {
      channel_code: 'web',
      name: 'Price list',
      method: 'local',
      format: 'csv',
      locale: 'en',
      config: { path: 'price-list' },
      output_template: [
        { name: 'id', source: { type: 'entity_id' } },
        {
          name: 'title',
          source: { type: 'template', template: `${inText('brand')} ${inText('name')}` }
        },
        { name: 'price', source: { type: 'template', template: inText('list_price') } },
        { name: 'country_of_origin', source: field('country_of_origin') }
      ],
      // Holds back the brands and materials, which the channel has as well
      validation_rules: [{ field: 'price', of: 'column', required: true }]
    },
    {
      channel_code: 'web',
      name: 'Shop sync with photos',
      method: 'local',
      format: 'json',
      locale: 'en',
      config: { path: 'shop-sync' },
      send: 'changes',
      assets: 'files',
      hourly: true
    },
    {
      channel_code: 'print',
      name: 'Swedish catalogue',
      method: 'file',
      format: 'csv',
      locale: 'sv-SE',
      output_template: [
        { name: 'id', source: { type: 'entity_id' } },
        { name: 'name', source: field('name') },
        { name: 'brand', source: field('brand') },
        { name: 'description', source: field('description') }
      ]
    }
  ];
};

/**
 * Adds delivery targets that need no credentials: downloads, and folders on the disk of the server.
 * Does nothing when one of their channels already has targets, so it can be run again. Seed the
 * locales and attributes first. Returns the number of targets added.
 */
export const seedDemoDeliveryTargets = async (
  db: DatabaseAdapter,
  ownerId: string,
  workspaceId = 'default'
) =>
  db.core.transaction(async tx => {
    const now = new Date();
    const access = await currentAccess(tx, { workspaceId, userId: ownerId, tokenId: null }, now);
    if (access === null) throw new Error('The demo delivery targets need an active owner');

    const ids = new Map(
      (await tx.attributes.listAttributes(workspaceId, false)).map(({ id, code }) => [code, id])
    );
    const targets = demoTargets(code => {
      const id = ids.get(code);
      if (id === undefined) {
        throw new Error(`The demo delivery targets need the attribute '${code}'`);
      }
      return id;
    });
    for (const channel of new Set(targets.map(target => target.channel_code))) {
      if ((await tx.deliveries.listTargets(workspaceId, channel)).length > 0) return 0;
    }

    for (const { hourly = false, config = {}, ...target } of targets) {
      const id = randomUUID();
      await tx.deliveries.createTarget({
        send: 'everything',
        validation_rules: [],
        output_template: null,
        assets: 'none',
        ...target,
        id,
        workspace_id: workspaceId,
        follows: 'live',
        config: normalizeConfig(target.method, config),
        assets_folder: DEFAULT_ASSETS_FOLDER,
        gdsn: null,
        amazon: null,
        merchant: null,
        fast_path: null,
        secret_encrypted: null,
        enabled: !hourly,
        owner_user_id: ownerId,
        reach: reachAtStart(access, 'export'),
        created_at: now,
        updated_at: now
      });
      if (!hourly) continue;
      const liveId = randomUUID();
      await tx.liveDeliveries.createDelivery(
        {
          id: liveId,
          workspace_id: workspaceId,
          name: target.name,
          selection: null,
          when_unmatched: 'remove',
          run_unchanged: false,
          full_due: false,
          owner_id: ownerId,
          pause_reason: null,
          created_at: now,
          updated_at: now
        },
        id
      );
      await saveLiveSchedule(tx, liveId, { type: 'interval', minutes: 60 });
      await setLiveEnabled(tx, liveId, false);
    }
    return targets.length;
  });
