import type { AmazonIssue } from '@hyllahq/api-types/amazon';
import type { DeliveryRejection } from '@hyllahq/api-types/deliveriesContract';
import type { DatabaseAdapter } from '../../../db/database';
import { runAccess } from '../../transfers/transferSupport';
import { type DeliveryEnvironment, secretOf } from '../deliverySending';
import { listingBodyOf, prepareAmazonListings } from './amazonDelivery';
import {
  createSpApiClient,
  type ListingBody,
  type PreviewResult,
  type SpApiClient,
  type SpApiExchange
} from './spApiClient';

/** The marketplace the examples of the static sandbox are for. */
export const SANDBOX_MARKETPLACE = 'ATVPDKIKX0DER';
const SANDBOX_SKU = 'GM-ZDPI-9B4E';
const BAD_SKU = 'BadSKU';

type Check = { name: string; error: string | null };

const expectThat = (holds: boolean, got: unknown) => {
  if (!holds) throw new Error(`Unexpected answer: ${JSON.stringify(got)}`);
};

const expectRefusal = async (ask: Promise<unknown>) => {
  const outcome = await ask.then(
    value => ({ value }),
    (error: unknown) => ({ error })
  );
  if ('value' in outcome) throw new Error('Amazon was expected to refuse it');
  const message = (outcome.error as Error).message;
  expectThat(message.includes('Invalid input'), message);
};

/** Makes every request of the connector to the static sandbox, and compares what is read. */
export const checkSandbox = async (client: SpApiClient): Promise<Check[]> => {
  const body: ListingBody = {
    productType: 'LUGGAGE',
    requirements: 'LISTING',
    attributes: { item_name: [{ value: 'Suitcase', marketplace_id: SANDBOX_MARKETPLACE }] }
  };
  const patch = {
    productType: 'LUGGAGE',
    patches: [
      {
        op: 'replace' as const,
        path: '/attributes/fulfillment_availability',
        value: [{ fulfillment_channel_code: 'DEFAULT', quantity: 1 }]
      }
    ]
  };
  const accepted = async (ask: Promise<{ accepted: boolean; issues: AmazonIssue[] }>) => {
    const result = await ask;
    expectThat(result.accepted && result.issues.length === 0, result);
  };
  const refused = async (ask: Promise<{ accepted: boolean; issues: AmazonIssue[] }>) => {
    const result = await ask;
    expectThat(!result.accepted && result.issues[0]?.code === 'BAD_REQUEST', result);
  };
  const cases: [string, () => Promise<void>][] = [
    [
      'Sign in and search product types',
      async () => {
        const found = await client.searchProductTypes('LUGGAGE');
        expectThat(
          found.some(item => item.name === 'LUGGAGE'),
          found
        );
      }
    ],
    // Its link leads nowhere, so the schema itself cannot be fetched here
    [
      'Get a product type definition',
      async () => void (await client.getProductTypeLink('LUGGAGE'))
    ],
    [
      'Get an unknown product type definition',
      () => expectRefusal(client.getProductTypeLink('INVALID'))
    ],
    ['Put a listing', () => accepted(client.putListing(SANDBOX_SKU, body))],
    ['Put a listing that is refused', () => refused(client.putListing(BAD_SKU, body))],
    ['Patch a listing', () => accepted(client.patchListing(SANDBOX_SKU, patch))],
    ['Patch a listing that is refused', () => refused(client.patchListing(BAD_SKU, patch))],
    [
      'Get a listing',
      async () => {
        const state = await client.getListing(SANDBOX_SKU);
        expectThat(
          state?.asin === 'B071VG5N9D' &&
            state.buyable &&
            state.issues.some(issue => issue.code === '90220' && issue.attributes[0] === 'size'),
          state
        );
      }
    ],
    ['Get a listing that is refused', () => expectRefusal(client.getListing(BAD_SKU))],
    ['Delete a listing', () => accepted(client.deleteListing(SANDBOX_SKU))],
    ['Delete a listing that is refused', () => refused(client.deleteListing(BAD_SKU))],
    [
      'Preview a valid listing',
      async () => {
        const result = await client.previewListing('VALIDATION_VALID', body);
        expectThat(result.valid && result.asin === 'B07N4M94X4', result);
      }
    ],
    [
      'Preview an invalid listing',
      async () => {
        const result = await client.previewListing('VALIDATION_INVALID', body);
        expectThat(
          !result.valid &&
            result.issues.some(
              issue => issue.code === '90220' && issue.attributes[0] === 'condition_type'
            ),
          result
        );
      }
    ]
  ];
  const checks: Check[] = [];
  for (const [name, run] of cases) {
    try {
      await run();
      checks.push({ name, error: null });
    } catch (error) {
      checks.push({ name, error: (error as Error).message });
    }
  }
  return checks;
};

/**
 * Asks Amazon what it would say about the listings of a target, without listing anything there or
 * storing anything about them here. Only the product type schemas are kept, as always.
 */
export const previewAmazonTarget = async (
  db: DatabaseAdapter,
  env: DeliveryEnvironment,
  {
    targetId,
    sku,
    limit,
    onResponse
  }: {
    targetId: string;
    sku?: string | undefined;
    limit: number;
    onResponse?: ((exchange: SpApiExchange) => void) | undefined;
  }
): Promise<{
  rejections: DeliveryRejection[];
  total: number;
  previews: ({ sku: string; parentSku: string | null; productType: string } & PreviewResult)[];
}> => {
  const target = await db.deliveries.getTargetById(targetId);
  if (target?.format !== 'amazon_listings' || target.amazon === null) {
    throw new Error('There is no Amazon target with that id');
  }
  const { access } = await runAccess(db, target.workspace_id, target.owner_user_id, {
    reach: target.reach,
    token_grant: null
  });
  const channel = await db.locales.getChannel(target.workspace_id, target.channel_code);
  if (channel === null) throw new Error('The channel is gone');
  const client = createSpApiClient({
    settings: target.amazon,
    secret: secretOf(target, env),
    apiUrl: env.amazonApiUrl,
    onResponse
  });
  const { listings, rejections } = await prepareAmazonListings({
    db,
    target,
    channel,
    access,
    client,
    publicAppUrl: env.publicAppUrl
  });
  const chosen = sku === undefined ? listings : listings.filter(item => item.sku === sku);
  const previews = [];
  for (const listing of chosen.slice(0, limit)) {
    previews.push({
      sku: listing.sku,
      parentSku: listing.parentSku,
      productType: listing.productType,
      ...(await client.previewListing(listing.sku, listingBodyOf(listing)))
    });
  }
  return { rejections, total: chosen.length, previews };
};
