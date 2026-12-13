import { carbonFootprintType } from '@hyllahq/api-types/attributeTypes/fixtureType';
import type { ServerPlugin } from './serverPlugin';

/** A plugin that adds one of everything, for tests. */
export const fixturePlugin: ServerPlugin = {
  code: 'dpp',
  attributeTypes: [{ definition: carbonFootprintType }],
  attributeGroups: [{ code: 'passport', label: 'Product passport' }],
  attributes: [
    {
      code: 'footprint',
      label: 'Footprint',
      type: 'dpp.carbon_footprint',
      config: { max_kg: 100 },
      groups: ['passport']
    }
  ],
  entityTypes: [{ code: 'certificate', label: 'Certificate', baseGroups: ['dpp.passport'] }]
};
