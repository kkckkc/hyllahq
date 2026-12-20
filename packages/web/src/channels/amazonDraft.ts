import type { AmazonSettings } from '@hyllahq/api-types/amazon';
import { type ColumnRow, columnRowsOf, templateOf } from './deliveryTemplateDraft';

export type AmazonProductTypeDraft = {
  productType: string;
  /** Browse node ids, separated by commas. */
  browseNodes: string;
  variationTheme: string;
  /** Named by the Amazon attribute. */
  columns: ColumnRow[];
};

/** The Amazon settings of a target as the form holds them. */
export type AmazonDraft = {
  marketplaceId: string;
  sellerId: string;
  clientId: string;
  skuField: string;
  priceField: string;
  stockField: string;
  productTypes: AmazonProductTypeDraft[];
};

export const amazonDraftOf = (settings: AmazonSettings | null): AmazonDraft => ({
  marketplaceId: settings?.marketplace_id ?? '',
  sellerId: settings?.seller_id ?? '',
  clientId: settings?.client_id ?? '',
  skuField: settings?.sku_field ?? '',
  priceField: settings?.price_field ?? '',
  stockField: settings?.stock_field ?? '',
  productTypes: (settings?.product_types ?? []).map(entry => ({
    productType: entry.product_type,
    browseNodes: entry.browse_nodes.join(', '),
    variationTheme: entry.variation_theme ?? '',
    columns: columnRowsOf(
      entry.columns.map(({ attribute, source }) => ({ name: attribute, source }))
    )
  }))
});

export const amazonSettingsOf = (draft: AmazonDraft): AmazonSettings => ({
  marketplace_id: draft.marketplaceId,
  seller_id: draft.sellerId,
  client_id: draft.clientId,
  sku_field: draft.skuField || null,
  price_field: draft.priceField || null,
  stock_field: draft.stockField || null,
  product_types: draft.productTypes.map(entry => ({
    product_type: entry.productType,
    browse_nodes: entry.browseNodes
      .split(',')
      .map(node => node.trim())
      .filter(node => node !== ''),
    variation_theme: entry.variationTheme || null,
    columns: templateOf(entry.columns).map(({ name, source }) => ({ attribute: name, source }))
  }))
});
