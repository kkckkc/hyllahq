import type { AttributeType } from '@hyllahq/api-types/attributesContract';
import type { BatteryCategory } from '@hyllahq/api-types/passportContract';

/**
 * The public data of a battery passport: Annex XIII, point 1, of Regulation (EU) 2023/1542, with
 * the label information of Annex VI, Part A, that its point (a) refers to.
 * `docs/battery-passport.md` lists the same and what the text was checked against; change both.
 */

type Need = 'required' | 'optional' | 'absent';

export type BatteryAttribute = {
  /** The code of the attribute, which is `battery_` followed by the field of the passport */
  field: string;
  label: string;
  /** The letter of Annex XIII, point 1 */
  point: string;
  description: string;
  type: AttributeType;
  config: Record<string, unknown>;
  localizable?: boolean;
  /** Whether a battery or its batch can have a value of its own, in place of that of the model */
  item?: boolean;
  needs: Record<BatteryCategory, Need>;
};

export const attributeCodeOf = ({ field }: Pick<BatteryAttribute, 'field'>) => `battery_${field}`;

export const BATTERY_FAMILIES: Record<BatteryCategory, { code: string; label: string }> = {
  ev: { code: 'battery_ev', label: 'Electric vehicle battery' },
  lmt: { code: 'battery_lmt', label: 'Light means of transport battery' },
  industrial: { code: 'battery_industrial', label: 'Industrial battery (above 2 kWh)' }
};

export const BATTERY_GROUP = { code: 'battery_passport', label: 'Battery passport' };
/** What a serial item or batch carries, for the passport of an individual battery. */
export const BATTERY_ITEM_GROUP = {
  code: 'battery_passport_item',
  label: 'Battery passport (individual batteries)'
};
export const BATTERY_EV_GROUP = {
  code: 'battery_passport_ev',
  label: 'Battery passport (electric vehicles)'
};

const REQUIRED = { ev: 'required', lmt: 'required', industrial: 'required' } as const;
const OPTIONAL = { ev: 'optional', lmt: 'optional', industrial: 'optional' } as const;
const EV_ONLY = { ev: 'required', lmt: 'absent', industrial: 'absent' } as const;

const text = { type: 'text', config: {} } as const;
const url = { type: 'text', config: { format: 'url' } } as const;
const number = (decimals: number, max?: number) =>
  ({
    type: 'number',
    config: { decimals, min: 0, ...(max === undefined ? {} : { max }) }
  }) as const;
const percentage = number(2, 100);
const temperature = {
  type: 'measurement',
  config: { family: 'temperature', default_unit: 'C' }
} as const;

const share = {
  code: 'share',
  label: 'Share by weight',
  kind: 'decimal',
  unit: '%',
  min: 0,
  max: 100
};

const FOOTPRINT_DATES =
  'Not required yet: applies per category once the acts under Article 7 are in force.';

export const BATTERY_ATTRIBUTES: readonly BatteryAttribute[] = [
  {
    field: 'manufacturer',
    label: 'Manufacturer',
    point: 'a',
    description: 'Name, trade name or trade mark and the addresses that identify the manufacturer.',
    ...text,
    needs: REQUIRED
  },
  {
    field: 'category',
    label: 'Battery category',
    point: 'a',
    description: 'The category of the battery under the regulation.',
    type: 'select',
    config: {
      options: [
        { code: 'ev', label: 'Electric vehicle battery' },
        { code: 'lmt', label: 'Light means of transport battery' },
        { code: 'industrial', label: 'Industrial battery' }
      ]
    },
    needs: REQUIRED
  },
  {
    field: 'model_identifier',
    label: 'Battery model identifier',
    point: 'a',
    description: 'Model identification and batch or serial number, or another identification.',
    ...text,
    needs: REQUIRED
  },
  {
    field: 'place_of_manufacture',
    label: 'Place of manufacture',
    point: 'a',
    description: 'The geographical location of the manufacturing plant.',
    ...text,
    item: true,
    needs: REQUIRED
  },
  {
    field: 'date_of_manufacture',
    label: 'Date of manufacture',
    point: 'a',
    description:
      'The month and year; use the first day of the month. Set it on each battery or its batch.',
    type: 'date',
    config: {},
    item: true,
    needs: OPTIONAL
  },
  {
    field: 'weight',
    label: 'Battery weight',
    point: 'a',
    description: 'The weight of the battery.',
    type: 'measurement',
    config: { family: 'weight', default_unit: 'kg', min: 0 },
    needs: REQUIRED
  },
  {
    field: 'extinguishing_agent',
    label: 'Usable extinguishing agent',
    point: 'a',
    description: 'The extinguishing agent that can be used on the battery.',
    ...text,
    needs: REQUIRED
  },
  {
    field: 'chemistry',
    label: 'Battery chemistry',
    point: 'b',
    description: 'The chemistry of the battery, such as LFP or NMC.',
    ...text,
    needs: REQUIRED
  },
  {
    field: 'hazardous_substances',
    label: 'Hazardous substances',
    point: 'b',
    description:
      "Hazardous substances in the battery other than mercury, cadmium or lead. Enter 'None' when there are none.",
    type: 'table',
    config: {
      columns: [
        { code: 'substance', label: 'Substance', kind: 'text', required: true },
        { code: 'cas_number', label: 'CAS number', kind: 'text' },
        share
      ]
    },
    needs: REQUIRED
  },
  {
    field: 'critical_raw_materials',
    label: 'Critical raw materials',
    point: 'b',
    description:
      "Critical raw materials in the battery above 0.1 % by weight. Enter 'None' when there are none.",
    type: 'table',
    config: {
      columns: [{ code: 'material', label: 'Material', kind: 'text', required: true }, share]
    },
    needs: REQUIRED
  },
  {
    field: 'carbon_footprint',
    label: 'Carbon footprint (kg CO2e/kWh)',
    point: 'c',
    description: `Per kWh of the total energy provided over the expected service life. ${FOOTPRINT_DATES}`,
    ...number(3),
    needs: OPTIONAL
  },
  {
    field: 'carbon_footprint_class',
    label: 'Carbon footprint performance class',
    point: 'c',
    description: FOOTPRINT_DATES,
    ...text,
    needs: OPTIONAL
  },
  {
    field: 'carbon_footprint_study',
    label: 'Carbon footprint study',
    point: 'c',
    description: `Link to the public version of the study. ${FOOTPRINT_DATES}`,
    ...url,
    needs: OPTIONAL
  },
  {
    field: 'due_diligence_report',
    label: 'Due diligence report',
    point: 'd',
    description:
      'Link to the report on responsible sourcing under Article 52(3). Not required yet: the due diligence obligations apply from 18 August 2027.',
    ...url,
    needs: OPTIONAL
  },
  {
    field: 'recycled_content',
    label: 'Recycled content',
    point: 'e',
    description:
      'The share of cobalt, lead, lithium and nickel recovered from waste, as documented under Article 8(1). Not required yet: applies from 18 August 2028, or from 18 August 2033 for light means of transport batteries.',
    type: 'table',
    config: {
      columns: [
        {
          code: 'material',
          label: 'Material',
          kind: 'select',
          required: true,
          options: [
            { code: 'cobalt', label: 'Cobalt' },
            { code: 'lead', label: 'Lead' },
            { code: 'lithium', label: 'Lithium' },
            { code: 'nickel', label: 'Nickel' }
          ]
        },
        { ...share, label: 'Recycled share', required: true }
      ]
    },
    needs: OPTIONAL
  },
  {
    field: 'renewable_content',
    label: 'Renewable content (%)',
    point: 'f',
    description: 'The share of renewable content.',
    ...percentage,
    needs: REQUIRED
  },
  {
    field: 'rated_capacity',
    label: 'Rated capacity (Ah)',
    point: 'g',
    description: 'The rated capacity in ampere-hours.',
    ...number(3),
    needs: REQUIRED
  },
  {
    field: 'minimum_voltage',
    label: 'Minimum voltage (V)',
    point: 'h',
    description: 'The minimum voltage.',
    ...number(3),
    needs: REQUIRED
  },
  {
    field: 'nominal_voltage',
    label: 'Nominal voltage (V)',
    point: 'h',
    description: 'The nominal voltage.',
    ...number(3),
    needs: REQUIRED
  },
  {
    field: 'maximum_voltage',
    label: 'Maximum voltage (V)',
    point: 'h',
    description: 'The maximum voltage.',
    ...number(3),
    needs: REQUIRED
  },
  {
    field: 'voltage_temperature_range',
    label: 'Voltage temperature range',
    point: 'h',
    description: 'The temperature range the voltages hold for, when relevant.',
    ...text,
    needs: OPTIONAL
  },
  {
    field: 'original_power',
    label: 'Original power capability (W)',
    point: 'i',
    description: 'The original power capability in watts.',
    ...number(2),
    needs: REQUIRED
  },
  {
    field: 'power_limits',
    label: 'Power limits',
    point: 'i',
    description: 'The limits of the power capability.',
    ...text,
    needs: REQUIRED
  },
  {
    field: 'power_temperature_range',
    label: 'Power temperature range',
    point: 'i',
    description: 'The temperature range the power capability holds for, when relevant.',
    ...text,
    needs: OPTIONAL
  },
  {
    field: 'expected_lifetime_cycles',
    label: 'Expected lifetime (cycles)',
    point: 'j',
    description: 'The expected battery lifetime in cycles.',
    ...number(0),
    needs: REQUIRED
  },
  {
    field: 'lifetime_reference_test',
    label: 'Lifetime reference test',
    point: 'j',
    description: 'The reference test used for the expected lifetime.',
    ...text,
    needs: REQUIRED
  },
  {
    field: 'exhaustion_threshold',
    label: 'Capacity threshold for exhaustion (%)',
    point: 'k',
    description: 'The remaining capacity at which the battery is exhausted.',
    ...percentage,
    needs: EV_ONLY
  },
  {
    field: 'idle_temperature_min',
    label: 'Lowest temperature when not in use',
    point: 'l',
    description: 'The lowest temperature the battery withstands when not in use.',
    ...temperature,
    needs: REQUIRED
  },
  {
    field: 'idle_temperature_max',
    label: 'Highest temperature when not in use',
    point: 'l',
    description: 'The highest temperature the battery withstands when not in use.',
    ...temperature,
    needs: REQUIRED
  },
  {
    field: 'idle_temperature_reference_test',
    label: 'Reference test for temperatures when not in use',
    point: 'l',
    description: 'The reference test used for the temperature range.',
    ...text,
    needs: REQUIRED
  },
  {
    field: 'warranty_period',
    label: 'Commercial warranty period',
    point: 'm',
    description: 'The period for which the commercial warranty for the calendar life applies.',
    ...text,
    needs: REQUIRED
  },
  {
    field: 'initial_efficiency',
    label: 'Initial round-trip energy efficiency (%)',
    point: 'n',
    description: 'The round-trip energy efficiency when new.',
    ...percentage,
    needs: REQUIRED
  },
  {
    field: 'half_life_efficiency',
    label: 'Round-trip energy efficiency at 50 % of cycle life (%)',
    point: 'n',
    description: 'The round-trip energy efficiency at half of the cycle life.',
    ...percentage,
    needs: REQUIRED
  },
  {
    field: 'cell_resistance',
    label: 'Internal cell resistance (Ω)',
    point: 'o',
    description: 'The internal resistance of a cell in ohm.',
    ...number(6),
    needs: REQUIRED
  },
  {
    field: 'pack_resistance',
    label: 'Internal pack resistance (Ω)',
    point: 'o',
    description: 'The internal resistance of the pack in ohm.',
    ...number(6),
    needs: REQUIRED
  },
  {
    field: 'cycle_life_c_rate',
    label: 'C-rate of the cycle-life test',
    point: 'p',
    description: 'The C-rate of the relevant cycle-life test.',
    ...text,
    needs: REQUIRED
  },
  {
    field: 'marking',
    label: 'Marking information',
    point: 'q',
    description:
      'The markings of Article 13(4) and (5): separate collection, and the symbols for cadmium and lead when they apply.',
    ...text,
    needs: REQUIRED
  },
  {
    field: 'declaration_of_conformity',
    label: 'EU declaration of conformity',
    point: 'r',
    description: 'Link to the EU declaration of conformity.',
    ...url,
    needs: REQUIRED
  },
  {
    field: 'waste_information',
    label: 'Waste prevention and management information',
    point: 's',
    description: 'Link to the information under Article 74(1), points (a) to (f).',
    ...url,
    localizable: true,
    needs: REQUIRED
  }
];
