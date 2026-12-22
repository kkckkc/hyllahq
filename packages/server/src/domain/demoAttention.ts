import { authorize } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../db/database';
import { createRequest } from './changeRequests/changeRequestService';
import { currentAccess } from './workspace/currentAccess';
import { setValue } from './values/valueService';

/** Holds the demo records that the home page counts as waiting for the admin. */
const DAYS_TO_EXPIRY = 14;

const dateOf = (date: Date) => date.toISOString().slice(0, 10);

/**
 * Leaves what the home page lists under "Needs you": upstream values that differ from ones set by
 * hand, a change request from the demo editor to approve and, with demo assets, a licence that
 * expires soon. Run after the demo users, records and assets exist.
 */
export const seedDemoAttention = async (db: DatabaseAdapter, workspaceId = 'default') => {
  const attributes = await db.attributes.listAttributes(workspaceId, false);
  const attributeId = (code: string) => attributes.find(attribute => attribute.code === code)?.id;
  // Values are set on the products, not on the variants below them
  const rootIds = async () => {
    const roots: string[] = [];
    for (let index = 1; roots.length < 4 && index <= 40; index++) {
      const id = await db.externalIdentifiers.findEntityId(
        workspaceId,
        'erp',
        `ITEM-${String(index).padStart(4, '0')}`
      );
      const entity = id ? await db.entities.getEntity(workspaceId, id) : null;
      if (entity && entity.parent_id === null) roots.push(entity.id);
    }
    return roots;
  };
  const roots = await rootIds();
  const counts = { conflicts: 0, requests: 0, licences: 0 };

  // A value set by hand, then a different one from the ERP import
  const conflicts = [
    { root: 0, code: 'vat_rate', hand: 25, upstream: 12 },
    { root: 1, code: 'vat_rate', hand: 25, upstream: 6 },
    { root: 2, code: 'launch_date', hand: '2026-03-01', upstream: '2026-04-15' }
  ];
  for (const { root, code, hand, upstream } of conflicts) {
    const entity = roots[root];
    const attribute = attributeId(code);
    if (!entity || !attribute) continue;
    const address = { entityId: entity, attributeId: attribute, locale: '' };
    await setValue(db, { workspaceId }, { ...address, source: 'ui' }, hand);
    await setValue(
      db,
      { workspaceId, job: 'demo-erp-import' },
      { ...address, source: 'import:erp' },
      upstream,
      { skipUnchanged: true }
    );
    counts.conflicts++;
  }

  const editor = await db.auth.getUserByUsername('demo-editor');
  const entity = roots[3];
  const onSale = attributeId('on_sale');
  const access = editor
    ? await currentAccess(db, { workspaceId, userId: editor.id, tokenId: null }, new Date())
    : null;
  if (editor && entity && onSale && access && authorize(access, 'data.view')) {
    await createRequest(
      db,
      { workspaceId, userId: editor.id, access },
      {
        entity_id: entity,
        title: 'Put the item on sale',
        items: [{ attribute_id: onSale, locale: '*', catalog: '*', channel: '*', value: true }],
        submit: true
      }
    );
    counts.requests++;
  }

  // The assets exist only when there is storage to hold their files
  const { items } = await db.assets.listAssets({
    workspaceId,
    sort: 'recent',
    limit: 1,
    offset: 0
  });
  const [asset] = items;
  if (asset) {
    const expires = new Date();
    expires.setDate(expires.getDate() + DAYS_TO_EXPIRY);
    await db.assets.updateAsset({
      ...asset,
      licence: 'licensed',
      licence_holder: 'Fjällbild Studio',
      expires_at: dateOf(expires)
    });
    counts.licences++;
  }
  return counts;
};
