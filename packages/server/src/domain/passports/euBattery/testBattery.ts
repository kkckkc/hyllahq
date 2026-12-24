import type { BatteryCategory } from '@hyllahq/api-types/passportContract';

/** The public data of a battery that has all that the template requires, for tests. */
export const completeBattery = (category: BatteryCategory): Record<string, unknown> => ({
  manufacturer: 'Brand AB',
  manufacturer_address: 'Storgatan 1, 111 22 Stockholm, Sweden',
  category,
  model_identifier: 'Model 1',
  place_of_manufacture: 'Skellefteå',
  country_of_manufacture: 'SE',
  date_of_manufacture: '2027-02-01',
  weight: { amount: 385.5, unit: 'kg' },
  extinguishing_agent: 'Water',
  chemistry: ['lithium_ion_nmc'],
  hazardous_substances: [{ substance: 'None' }],
  critical_raw_materials: [{ material: 'cobalt', share: '3' }],
  renewable_content: 0,
  rated_capacity: 75,
  minimum_voltage: 300,
  nominal_voltage: 400,
  maximum_voltage: 450,
  original_power: 150000,
  power_limits: [{ power: '120000', temperature_min: '0', temperature_max: '40.5' }],
  expected_lifetime_cycles: 1500,
  lifetime_reference_test: 'IEC 62660-1',
  ...(category === 'ev' ? { exhaustion_threshold: 80 } : {}),
  idle_temperature_min: { amount: -20, unit: 'C' },
  idle_temperature_max: { amount: 45, unit: 'C' },
  idle_temperature_reference_test: 'IEC 62660-2',
  warranty_period: 96,
  initial_efficiency: 95,
  half_life_efficiency: 90,
  cell_resistance: 0.001,
  pack_resistance: 0.05,
  cycle_life_c_rate: 1,
  marking: ['none_symbol'],
  declaration_of_conformity: [
    { url: 'https://brand.example/doc.pdf', content_type: 'pdf', sha256: 'a'.repeat(64) }
  ],
  waste_information: 'https://brand.example/waste'
});
