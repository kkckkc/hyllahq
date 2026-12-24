import { type BatteryCategory, BATTERY_CATEGORIES } from '@hyllahq/api-types/passportContract';
import type { RegistrationProblem } from '@hyllahq/api-types/passportRegistry';
import { Ajv2020, type ErrorObject } from 'ajv/dist/2020.js';
import { BATTERY_ATTRIBUTES } from '../batteryTemplate';
import { EU_SUBGROUPS, type EuBattery } from './buildEuBattery';
import commonSchema from './schemas/common.schema.json' with { type: 'json' };
import coreSchema from './schemas/core.schema.json' with { type: 'json' };
import batteriesSchema from './schemas/pub-batteries.schema.json' with { type: 'json' };
import evbSchema from './schemas/pub-evb.schema.json' with { type: 'json' };
import indSchema from './schemas/pub-ind.schema.json' with { type: 'json' };
import lmtSchema from './schemas/pub-lmt.schema.json' with { type: 'json' };

const SUBGROUP_SCHEMAS = { ev: evbSchema, lmt: lmtSchema, industrial: indSchema } as const;

const EMAIL = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

const createValidators = () => {
  // The schemas have messages under a keyword of their own, which strict mode refuses
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  ajv.addFormat('uri', text => /^[a-z][a-z0-9+.-]*:[^\s]+$/i.test(text) && URL.canParse(text));
  ajv.addFormat('email', EMAIL);
  ajv.addFormat('date-time', text => DATE_TIME.test(text) && !Number.isNaN(Date.parse(text)));
  ajv.addSchema([commonSchema, coreSchema, batteriesSchema]);
  return Object.fromEntries(
    BATTERY_CATEGORIES.map(category => [category, ajv.compile(SUBGROUP_SCHEMAS[category])])
  );
};
let validators: ReturnType<typeof createValidators> | undefined;

/** The fields of the passport behind each property that can be missing or wrong. */
const FIELDS: Record<string, readonly string[]> = {
  manufacturerIdentification: ['manufacturer'],
  manufacturerPostalAddress: ['manufacturer_address'],
  manufacturerWebsite: ['manufacturer_website'],
  manufacturerEmail: ['manufacturer_email'],
  manufacturingPlace: ['place_of_manufacture', 'country_of_manufacture'],
  manufacturingLocality: ['place_of_manufacture'],
  manufacturingRegion: ['place_of_manufacture'],
  manufacturingCountry: ['country_of_manufacture'],
  manufacturingDate: ['date_of_manufacture'],
  batteryWeight: ['weight'],
  batteryCapacity: ['rated_capacity'],
  batteryChemistry: ['chemistry'],
  otherValue: ['other_chemistry'],
  extinguishingAgent: ['extinguishing_agent'],
  criticalRawMaterials: ['critical_raw_materials'],
  renewableContentShare: ['renewable_content'],
  minimalVoltage: ['minimum_voltage'],
  nominalVoltage: ['nominal_voltage'],
  maximumVoltage: ['maximum_voltage'],
  originalPowerCapability: ['original_power'],
  powerLimit: ['power_limits'],
  notInUseTemperatureRange: [
    'idle_temperature_min',
    'idle_temperature_max',
    'idle_temperature_reference_test'
  ],
  valueRange: ['idle_temperature_min', 'idle_temperature_max'],
  notInUseTemperatureRangeTest: ['idle_temperature_reference_test'],
  commercialWarrantyPeriod: ['warranty_period'],
  internalCellResistance: ['cell_resistance'],
  internalPackResistance: ['pack_resistance'],
  cycleLifeDischargeCRate: ['cycle_life_discharge_c_rate'],
  chemicalSymbol: ['marking'],
  euDeclarationOfConformity: ['declaration_of_conformity'],
  wasteBatteryPreventionManagementInfo: ['waste_information'],
  expectedLifetimeCycles: ['expected_lifetime_cycles'],
  cycleLifeReferenceTest: ['lifetime_reference_test'],
  capacityExhaustionThreshold: ['exhaustion_threshold'],
  initialRoundTripEnergyEfficiency: ['initial_efficiency'],
  roundTripEfficiencyAtHalfCycleLife: ['half_life_efficiency'],
  cycleLifeChargeCRate: ['cycle_life_c_rate']
};

/** The label of a field: that of the channel's attribute, or of the template when it has none. */
export const fieldLabel = (field: string, labels: ReadonlyMap<string, { label: string }>): string =>
  labels.get(field)?.label ??
  BATTERY_ATTRIBUTES.find(attribute => attribute.field === field)?.label ??
  field;

/** What an error is about, by the narrowest property that stands for a field. */
const propertyOf = ({ instancePath, params }: ErrorObject) => {
  const path = [...instancePath.split('/').slice(1), String(params['missingProperty'] ?? '')];
  return path.findLast(part => Object.hasOwn(FIELDS, part)) ?? path.find(part => part !== '');
};

/** What keeps the document from the format of the Commission, by the label of the attribute. */
export const checkEuBattery = (
  document: EuBattery,
  category: BatteryCategory,
  data: Readonly<Record<string, unknown>>,
  labels: ReadonlyMap<string, { label: string }> = new Map()
): RegistrationProblem[] => {
  validators ??= createValidators();
  const validate = validators[category]!;
  if (validate(document)) return [];
  const problems = new Map<string, RegistrationProblem>();
  for (const error of validate.errors ?? []) {
    // These only sum up the errors below them
    if (error.keyword === 'if' || error.keyword === 'anyOf') continue;
    const property = propertyOf(error);
    const fields = FIELDS[property ?? ''];
    if (fields === undefined) {
      const name = property ?? '';
      problems.set(name, { kind: 'invalid', field: name || null, message: error.message ?? '' });
      continue;
    }
    const absent = fields.filter(field => data[field] === undefined);
    for (const field of absent.length > 0 ? absent : fields) {
      problems.set(field, {
        kind: data[field] === undefined ? 'missing' : 'invalid',
        field: fieldLabel(field, labels),
        message: data[field] === undefined ? '' : (error.message ?? '')
      });
    }
  }
  return [...problems.values()];
};

/** The registry's code of a category. */
export const registryGroupOf = (category: BatteryCategory) => EU_SUBGROUPS[category].registry;
