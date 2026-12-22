import { describe, expect, it } from 'vitest';
import { merchantDraftOf, merchantSettingsOf } from './merchantDraft';

describe('Merchant draft', () => {
  it('gives back the settings it was made from', () => {
    const settings = {
      merchant_id: '42',
      data_source: 'accounts/42/dataSources/7',
      content_language: 'sv',
      feed_label: 'SE'
    };
    expect(merchantSettingsOf(merchantDraftOf(settings))).toEqual(settings);
  });

  it('trims what was typed, and writes the language and the label as Google does', () => {
    expect(
      merchantSettingsOf({
        merchantId: ' 42 ',
        dataSource: ' accounts/42/dataSources/7 ',
        contentLanguage: ' SV ',
        feedLabel: ' se '
      })
    ).toEqual({
      merchant_id: '42',
      data_source: 'accounts/42/dataSources/7',
      content_language: 'sv',
      feed_label: 'SE'
    });
  });

  it('starts empty for a new target', () => {
    expect(merchantDraftOf(null)).toEqual({
      merchantId: '',
      dataSource: '',
      contentLanguage: '',
      feedLabel: ''
    });
  });
});
