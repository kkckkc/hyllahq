import type { AmazonSettings } from '@hyllahq/api-types/amazon';
import { expect, it } from 'vitest';
import type { AmazonItemDb } from '../db/deliveriesDatabase';
import { hashOf } from './amazonDelivery';
import { buildOffer } from './amazonItem';
import { planAmazonOffers } from './amazonOffers';

const settings: AmazonSettings = {
  marketplace_id: 'A1PA6795UKMFR9',
  seller_id: 'S',
  client_id: 'c',
  sku_field: null,
  price_field: 'price',
  stock_field: 'stock',
  product_types: []
};
const euro = (amount: string) => ({ amount, currency: 'EUR' });
const row = (values: Record<string, unknown>, entity_id = 'a') => ({ entity_id, level: 0, values });
const before = { name: 'Bag', price: [euro('10.00')], stock: 4 };
const offerHash = (values: Record<string, unknown>) => hashOf(buildOffer({ values }, settings));

const itemOf = (patch: Partial<AmazonItemDb> = {}): AmazonItemDb => ({
  target_id: 't',
  entity_id: 'a',
  workspace_id: 'default',
  sku: 'A',
  parent_sku: null,
  product_type: 'LUGGAGE',
  asin: null,
  content_hash: 'content',
  offer_hash: offerHash(before),
  status: 'live',
  issues: [],
  rejection_ids: [],
  run_id: null,
  sent_at: new Date(),
  checked_at: null,
  ...patch
});

const plan = (
  values: Record<string, unknown>,
  { fields = ['price', 'stock'], item = {} as Partial<AmazonItemDb> } = {}
) =>
  planAmazonOffers(
    [row(values)],
    [{ entity_id: 'a', root_id: 'a', history_sequence: 8, row: row(before) }],
    [itemOf(item)],
    settings,
    { fields }
  );
const names = (...args: Parameters<typeof plan>) =>
  plan(...args).map(offer => Object.keys(offer.attributes));

it('sends only what changed of the price and stock', () => {
  const after = { ...before, name: 'New', stock: 3 };
  const [offer] = plan(after);
  expect(offer).toMatchObject({
    attributes: { fulfillment_availability: [{ quantity: 3 }] },
    offerHash: offerHash(after),
    held: { history_sequence: 8, row: { values: { ...before, stock: 3 } } }
  });
  expect(Object.keys(offer!.attributes)).toEqual(['fulfillment_availability']);
  expect(plan({ ...before, name: 'New' })).toEqual([]);
});

it('leaves a field that is not chosen for a full delivery to find', () => {
  const after = { ...before, price: [euro('11.00')], stock: 3 };
  const [offer] = plan(after, { fields: ['stock'] });
  expect(Object.keys(offer!.attributes)).toEqual(['fulfillment_availability']);
  expect(offer!.offerHash).toBe(offerHash({ ...before, stock: 3 }));
  expect(offer!.offerHash).not.toBe(offerHash(after));
});

it('leaves out a value that is gone, and a price in another currency', () => {
  expect(plan({ ...before, stock: null })).toEqual([]);
  expect(names({ stock: 3 })).toEqual([['fulfillment_availability']]);
  expect(plan({ ...before, price: [euro('10.00'), { amount: '9.00', currency: 'SEK' }] })).toEqual(
    []
  );
});

it('sends all that is chosen when it is not known what Amazon has', () => {
  const item = { offer_hash: '' };
  expect(names(before, { item })).toEqual([['purchasable_offer', 'fulfillment_availability']]);
  expect(plan(before, { item })[0]!.offerHash).toBe(offerHash(before));
  expect(plan(before, { item, fields: ['stock'] })[0]!.offerHash).toBe('');
});

it('leaves listings that a full delivery has to send to it', () => {
  const after = { ...before, stock: 3 };
  expect(plan(after, { item: { content_hash: '' } })).toEqual([]);
  expect(plan(after, { item: { status: 'deleted' } })).toEqual([]);
  expect(plan(after, { item: { entity_id: 'other' } })).toEqual([]);
});

it('puts those refused before last', () => {
  const offers = planAmazonOffers(
    ['a', 'b'].map(id => row({ ...before, stock: 3 }, id)),
    ['a', 'b'].map(id => ({
      entity_id: id,
      root_id: id,
      history_sequence: 8,
      row: row(before, id)
    })),
    [itemOf({ offer_hash: '' }), itemOf({ entity_id: 'b' })],
    settings,
    { fields: ['stock'] }
  );
  expect(offers.map(offer => offer.entity.entity_id)).toEqual(['b', 'a']);
});
