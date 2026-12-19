import { describe, expect, it } from 'vitest';
import { gdsnDraftOf, gdsnSettingsOf } from './gdsnDraft';

describe('gdsn settings draft', () => {
  const settings = {
    information_provider_gln: '7300000000006',
    information_provider_name: 'Acme',
    data_pool_gln: '7300000000013',
    target_market: '752',
    recipient_glns: ['7300000000020', '7300000000037'],
    additional_locales: ['sv'],
    hierarchy: { relation_type: 'contains', quantity_field: 'quantity' },
    response_path: 'in'
  };

  it('gives back the settings it was made from', () => {
    expect(gdsnSettingsOf(gdsnDraftOf(settings), true)).toEqual(settings);
  });

  it('leaves out what is empty, and the directory without SFTP', () => {
    expect(
      gdsnSettingsOf({ ...gdsnDraftOf(settings), recipients: ' ', relationType: '' }, false)
    ).toMatchObject({ recipient_glns: [], hierarchy: null, response_path: null });
  });
});
