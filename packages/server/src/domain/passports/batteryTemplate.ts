import type { AttributeType } from '@hyllahq/api-types/attributesContract';
import type { RestrictedAccessLevel } from '@hyllahq/api-types/passportAccess';
import type { BatteryCategory } from '@hyllahq/api-types/passportContract';
import {
  BATTERY_CHEMISTRIES,
  CHEMICAL_SYMBOLS,
  CRITICAL_RAW_MATERIALS,
  optionsOf
} from './euBattery/euCodes';

/**
 * The data of a battery passport: Annex XIII of Regulation (EU) 2023/1542. Point 1 is public, with
 * the label information of Annex VI, Part A, that its point (a) refers to; points 2 to 4 are for
 * readers with an access code.
 * `docs/battery-passport.md` lists the same and what the text was checked against; change both.
 */

type Need = 'required' | 'optional' | 'absent';

export type BatteryAttribute = {
  /** The code of the attribute, which is `battery_` followed by the field of the passport */
  field: string;
  label: string;
  /** The point of Annex XIII, such as `1(a)` */
  point: string;
  /** Who the data is restricted to; left out for public data */
  access?: RestrictedAccessLevel;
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
/** Apart from the public data, so that a role can be limited to one or the other. */
export const BATTERY_RESTRICTED_GROUP = {
  code: 'battery_passport_restricted',
  label: 'Battery passport (restricted)'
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
    point: '1(a)',
    description: 'Name, registered trade name or registered trade mark of the manufacturer.',
    ...text,
    needs: REQUIRED
  },
  {
    field: 'manufacturer_address',
    label: 'Manufacturer address',
    point: '1(a)',
    description: 'The postal address of the single contact point of the manufacturer.',
    ...text,
    needs: REQUIRED
  },
  {
    field: 'manufacturer_website',
    label: 'Manufacturer website',
    point: '1(a)',
    description: 'The web address of the manufacturer, when there is one.',
    ...url,
    needs: OPTIONAL
  },
  {
    field: 'manufacturer_email',
    label: 'Manufacturer email',
    point: '1(a)',
    description: 'The email address of the manufacturer, when there is one.',
    ...text,
    needs: OPTIONAL
  },
  {
    field: 'category',
    label: 'Battery category',
    point: '1(a)',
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
    point: '1(a)',
    description: 'Model identification and batch or serial number, or another identification.',
    ...text,
    needs: REQUIRED
  },
  {
    field: 'place_of_manufacture',
    label: 'Place of manufacture',
    point: '1(a)',
    description: 'The town or region of the manufacturing plant.',
    ...text,
    item: true,
    needs: REQUIRED
  },
  {
    field: 'country_of_manufacture',
    label: 'Country of manufacture',
    point: '1(a)',
    description: 'The two capital letters of the country of the manufacturing plant, such as SE.',
    type: 'text',
    config: { pattern: '^[A-Z]{2}$', pattern_message: 'Use two capital letters, such as SE' },
    item: true,
    needs: REQUIRED
  },
  {
    field: 'date_of_manufacture',
    label: 'Date of manufacture',
    point: '1(a)',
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
    point: '1(a)',
    description: 'The weight of the battery.',
    type: 'measurement',
    config: { family: 'weight', default_unit: 'kg', min: 0 },
    needs: REQUIRED
  },
  {
    field: 'extinguishing_agent',
    label: 'Usable extinguishing agent',
    point: '1(a)',
    description: 'The extinguishing agent that can be used on the battery.',
    ...text,
    localizable: true,
    needs: REQUIRED
  },
  {
    field: 'chemistry',
    label: 'Battery chemistry',
    point: '1(b)',
    description: 'The chemistry of the battery.',
    type: 'multi_select',
    config: { options: optionsOf(BATTERY_CHEMISTRIES), min_items: 1 },
    needs: REQUIRED
  },
  {
    field: 'other_chemistry',
    label: 'Other battery chemistry',
    point: '1(b)',
    description: "The name of the chemistry when 'Other battery chemistry' is chosen.",
    ...text,
    needs: OPTIONAL
  },
  {
    field: 'hazardous_substances',
    label: 'Hazardous substances',
    point: '1(b)',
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
    point: '1(b)',
    description:
      "Critical raw materials in the battery above 0.1 % by weight. Choose 'No critical raw material' when there are none.",
    type: 'table',
    config: {
      columns: [
        {
          code: 'material',
          label: 'Material',
          kind: 'select',
          required: true,
          options: optionsOf(CRITICAL_RAW_MATERIALS)
        },
        share
      ]
    },
    needs: REQUIRED
  },
  {
    field: 'carbon_footprint',
    label: 'Carbon footprint (kg CO2e/kWh)',
    point: '1(c)',
    description: `Per kWh of the total energy provided over the expected service life. ${FOOTPRINT_DATES}`,
    ...number(3),
    needs: OPTIONAL
  },
  {
    field: 'carbon_footprint_class',
    label: 'Carbon footprint performance class',
    point: '1(c)',
    description: FOOTPRINT_DATES,
    ...text,
    needs: OPTIONAL
  },
  {
    field: 'carbon_footprint_study',
    label: 'Carbon footprint study',
    point: '1(c)',
    description: `Link to the public version of the study. ${FOOTPRINT_DATES}`,
    ...url,
    needs: OPTIONAL
  },
  {
    field: 'due_diligence_report',
    label: 'Due diligence report',
    point: '1(d)',
    description:
      'Link to the report on responsible sourcing under Article 52(3). Not required yet: the due diligence obligations apply from 18 August 2027.',
    ...url,
    needs: OPTIONAL
  },
  {
    field: 'recycled_content',
    label: 'Recycled content',
    point: '1(e)',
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
    point: '1(f)',
    description: 'The share of renewable content.',
    ...percentage,
    needs: REQUIRED
  },
  {
    field: 'rated_capacity',
    label: 'Rated capacity (Ah)',
    point: '1(g)',
    description: 'The rated capacity in ampere-hours.',
    ...number(3),
    needs: REQUIRED
  },
  {
    field: 'minimum_voltage',
    label: 'Minimum voltage (V)',
    point: '1(h)',
    description: 'The minimum voltage.',
    ...number(3),
    needs: REQUIRED
  },
  {
    field: 'nominal_voltage',
    label: 'Nominal voltage (V)',
    point: '1(h)',
    description: 'The nominal voltage.',
    ...number(3),
    needs: REQUIRED
  },
  {
    field: 'maximum_voltage',
    label: 'Maximum voltage (V)',
    point: '1(h)',
    description: 'The maximum voltage.',
    ...number(3),
    needs: REQUIRED
  },
  {
    field: 'voltage_temperature_range',
    label: 'Voltage temperature range',
    point: '1(h)',
    description: 'The temperature range the voltages hold for, when relevant.',
    ...text,
    needs: OPTIONAL
  },
  {
    field: 'original_power',
    label: 'Original power capability (W)',
    point: '1(i)',
    description: 'The original power capability in watts.',
    ...number(2),
    needs: REQUIRED
  },
  {
    field: 'power_limits',
    label: 'Power limits',
    point: '1(i)',
    description:
      'The limits of the power capability, each with the temperatures it holds for when relevant.',
    type: 'table',
    config: {
      columns: [
        { code: 'power', label: 'Power', kind: 'decimal', unit: 'W', min: 0, required: true },
        { code: 'temperature_min', label: 'From', kind: 'decimal', unit: '°C' },
        { code: 'temperature_max', label: 'To', kind: 'decimal', unit: '°C' }
      ]
    },
    needs: REQUIRED
  },
  {
    field: 'power_temperature_range',
    label: 'Power temperature range',
    point: '1(i)',
    description: 'The temperature range the power capability holds for, when relevant.',
    ...text,
    needs: OPTIONAL
  },
  {
    field: 'expected_lifetime_cycles',
    label: 'Expected lifetime (cycles)',
    point: '1(j)',
    description: 'The expected battery lifetime in cycles.',
    ...number(0),
    needs: REQUIRED
  },
  {
    field: 'lifetime_reference_test',
    label: 'Lifetime reference test',
    point: '1(j)',
    description: 'The reference test used for the expected lifetime.',
    ...text,
    localizable: true,
    needs: REQUIRED
  },
  {
    field: 'exhaustion_threshold',
    label: 'Capacity threshold for exhaustion (%)',
    point: '1(k)',
    description: 'The remaining capacity at which the battery is exhausted.',
    ...percentage,
    needs: EV_ONLY
  },
  {
    field: 'idle_temperature_min',
    label: 'Lowest temperature when not in use',
    point: '1(l)',
    description: 'The lowest temperature the battery withstands when not in use.',
    ...temperature,
    needs: REQUIRED
  },
  {
    field: 'idle_temperature_max',
    label: 'Highest temperature when not in use',
    point: '1(l)',
    description: 'The highest temperature the battery withstands when not in use.',
    ...temperature,
    needs: REQUIRED
  },
  {
    field: 'idle_temperature_reference_test',
    label: 'Reference test for temperatures when not in use',
    point: '1(l)',
    description: 'The reference test used for the temperature range.',
    ...text,
    localizable: true,
    needs: REQUIRED
  },
  {
    field: 'warranty_period',
    label: 'Commercial warranty period (months)',
    point: '1(m)',
    description: 'The period for which the commercial warranty for the calendar life applies.',
    ...number(1),
    needs: REQUIRED
  },
  {
    field: 'initial_efficiency',
    label: 'Initial round-trip energy efficiency (%)',
    point: '1(n)',
    description: 'The round-trip energy efficiency when new.',
    ...percentage,
    needs: REQUIRED
  },
  {
    field: 'half_life_efficiency',
    label: 'Round-trip energy efficiency at 50 % of cycle life (%)',
    point: '1(n)',
    description: 'The round-trip energy efficiency at half of the cycle life.',
    ...percentage,
    needs: REQUIRED
  },
  {
    field: 'cell_resistance',
    label: 'Internal cell resistance (Ω)',
    point: '1(o)',
    description: 'The internal resistance of a cell in ohm.',
    ...number(6),
    needs: REQUIRED
  },
  {
    field: 'pack_resistance',
    label: 'Internal pack resistance (Ω)',
    point: '1(o)',
    description: 'The internal resistance of the pack in ohm.',
    ...number(6),
    needs: REQUIRED
  },
  {
    field: 'cycle_life_c_rate',
    label: 'C-rate of the cycle-life test, charging (1/h)',
    point: '1(p)',
    description: 'The C-rate at which the battery is charged in the relevant cycle-life test.',
    ...number(3),
    needs: REQUIRED
  },
  {
    field: 'cycle_life_discharge_c_rate',
    label: 'C-rate of the cycle-life test, discharging (1/h)',
    point: '1(p)',
    description: 'The C-rate at which the battery is discharged in the relevant cycle-life test.',
    ...number(3),
    needs: OPTIONAL
  },
  {
    field: 'marking',
    label: 'Marking information',
    point: '1(q)',
    description:
      'The symbols of Article 13(5) on the battery. The passport always states the symbol for separate collection, which every battery has.',
    type: 'multi_select',
    config: { options: optionsOf(CHEMICAL_SYMBOLS), min_items: 1 },
    needs: REQUIRED
  },
  {
    field: 'declaration_of_conformity',
    label: 'EU declaration of conformity',
    point: '1(r)',
    description:
      'Where the EU declaration of conformity is, a row per language. The checksum is the SHA-256 of the file, in hexadecimal.',
    type: 'table',
    config: {
      columns: [
        {
          code: 'url',
          label: 'Address',
          kind: 'text',
          required: true,
          pattern: '^https?://\\S+$'
        },
        {
          code: 'content_type',
          label: 'File type',
          kind: 'select',
          required: true,
          options: [
            { code: 'pdf', label: 'PDF' },
            { code: 'html', label: 'Web page (HTML)' }
          ]
        },
        { code: 'language', label: 'Language, such as en-IE', kind: 'text' },
        {
          code: 'sha256',
          label: 'SHA-256',
          kind: 'text',
          required: true,
          pattern: '^[0-9a-fA-F]{64}$'
        }
      ]
    },
    needs: REQUIRED
  },
  {
    field: 'waste_information',
    label: 'Waste prevention and management information',
    point: '1(s)',
    description: 'Link to the information under Article 74(1), points (a) to (f).',
    ...url,
    localizable: true,
    needs: REQUIRED
  },
  {
    field: 'detailed_composition',
    label: 'Detailed composition',
    point: '2(a)',
    access: 'composition',
    description: 'The materials of the cathode, anode, electrolyte and other components.',
    type: 'table',
    config: {
      columns: [
        { code: 'component', label: 'Component', kind: 'text', required: true },
        { code: 'material', label: 'Material', kind: 'text', required: true },
        share
      ]
    },
    needs: REQUIRED
  },
  {
    field: 'spare_part_numbers',
    label: 'Part numbers of components',
    point: '2(b)',
    access: 'spare_parts',
    description: 'The part number of each component.',
    type: 'table',
    config: {
      columns: [
        { code: 'component', label: 'Component', kind: 'text', required: true },
        { code: 'part_number', label: 'Part number', kind: 'text', required: true }
      ]
    },
    needs: REQUIRED
  },
  {
    field: 'spare_part_sources',
    label: 'Sources of spare parts',
    point: '2(b)',
    access: 'spare_parts',
    description: 'Contact details of the sources of replacement spares.',
    type: 'table',
    config: {
      columns: [
        { code: 'name', label: 'Name', kind: 'text', required: true },
        { code: 'contact', label: 'Contact details', kind: 'text', required: true }
      ]
    },
    needs: REQUIRED
  },
  {
    field: 'exploded_diagrams',
    label: 'Exploded diagrams',
    point: '2(c)',
    access: 'dismantling',
    description:
      'Link to exploded diagrams that show where the cells are. The file is only as protected as the place it is kept.',
    ...url,
    needs: REQUIRED
  },
  {
    field: 'disassembly_sequence',
    label: 'Disassembly sequence',
    point: '2(c)',
    access: 'dismantling',
    description: 'The steps to take the battery apart, in order.',
    ...text,
    needs: REQUIRED
  },
  {
    field: 'fastenings',
    label: 'Fastening techniques',
    point: '2(c)',
    access: 'dismantling',
    description: 'The type and number of the fastening techniques to be unlocked.',
    type: 'table',
    config: {
      columns: [
        { code: 'technique', label: 'Technique', kind: 'text', required: true },
        { code: 'count', label: 'Number', kind: 'integer', required: true, min: 0 }
      ]
    },
    needs: REQUIRED
  },
  {
    field: 'disassembly_tools',
    label: 'Tools for disassembly',
    point: '2(c)',
    access: 'dismantling',
    description: 'The tools that disassembly takes.',
    ...text,
    needs: REQUIRED
  },
  {
    field: 'damage_warnings',
    label: 'Warnings of damage',
    point: '2(c)',
    access: 'dismantling',
    description: "Warnings when parts can be damaged. Enter 'None' when there is no such risk.",
    ...text,
    needs: REQUIRED
  },
  {
    field: 'cell_count',
    label: 'Number of cells',
    point: '2(c)',
    access: 'dismantling',
    description: 'The number of cells used.',
    ...number(0),
    needs: REQUIRED
  },
  {
    field: 'cell_layout',
    label: 'Layout of cells',
    point: '2(c)',
    access: 'dismantling',
    description: 'How the cells are laid out.',
    ...text,
    needs: REQUIRED
  },
  {
    field: 'safety_measures',
    label: 'Safety measures',
    point: '2(d)',
    access: 'safety',
    description: 'The safety measures to take with the battery.',
    ...text,
    needs: REQUIRED
  },
  {
    field: 'test_reports',
    label: 'Results of test reports',
    point: '3',
    access: 'test_reports',
    description:
      'The results of the reports that prove compliance with the regulation. A linked file is only as protected as the place it is kept.',
    type: 'table',
    config: {
      columns: [
        { code: 'test', label: 'Test', kind: 'text', required: true },
        { code: 'result', label: 'Result', kind: 'text', required: true },
        { code: 'report', label: 'Link to the report', kind: 'text' }
      ]
    },
    needs: REQUIRED
  },
  {
    field: 'performance_values',
    label: 'Performance and durability values',
    point: '4',
    access: 'individual_battery',
    description:
      'The values of the parameters of Article 10(1) when placed on the market and when the status changes.',
    type: 'table',
    config: {
      columns: [
        { code: 'parameter', label: 'Parameter', kind: 'text', required: true },
        { code: 'value', label: 'Value', kind: 'text', required: true },
        { code: 'recorded', label: 'Recorded on', kind: 'text' }
      ]
    },
    needs: OPTIONAL
  },
  {
    field: 'state_of_health',
    label: 'State of health (%)',
    point: '4',
    access: 'individual_battery',
    description: 'The state of health under Article 14.',
    ...percentage,
    needs: OPTIONAL
  },
  {
    field: 'status',
    label: 'Battery status',
    point: '4',
    access: 'individual_battery',
    description: 'The status of the battery.',
    type: 'select',
    config: {
      options: [
        { code: 'original', label: 'Original' },
        { code: 'repurposed', label: 'Repurposed' },
        { code: 'reused', label: 'Re-used' },
        { code: 'remanufactured', label: 'Remanufactured' },
        { code: 'waste', label: 'Waste' }
      ]
    },
    needs: OPTIONAL
  },
  {
    field: 'charging_cycles',
    label: 'Charging and discharging cycles',
    point: '4',
    access: 'individual_battery',
    description: 'The number of charging and discharging cycles so far.',
    ...number(0),
    needs: OPTIONAL
  },
  {
    field: 'negative_events',
    label: 'Negative events',
    point: '4',
    access: 'individual_battery',
    description: 'Negative events, such as accidents.',
    type: 'table',
    config: {
      columns: [
        { code: 'date', label: 'Date', kind: 'text' },
        { code: 'event', label: 'Event', kind: 'text', required: true }
      ]
    },
    needs: OPTIONAL
  },
  {
    field: 'operating_conditions',
    label: 'Operating conditions',
    point: '4',
    access: 'individual_battery',
    description:
      'Periodic records of the operating conditions, including temperature and state of charge.',
    type: 'table',
    config: {
      columns: [
        { code: 'recorded', label: 'Recorded on', kind: 'text', required: true },
        { code: 'temperature', label: 'Temperature', kind: 'decimal', unit: '°C' },
        {
          code: 'state_of_charge',
          label: 'State of charge',
          kind: 'decimal',
          unit: '%',
          min: 0,
          max: 100
        }
      ]
    },
    needs: OPTIONAL
  }
];
