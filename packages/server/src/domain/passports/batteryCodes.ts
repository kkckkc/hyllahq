/**
 * Code lists of battery passports, adapted (codes in snake case, some labels) from release 2.0.0 of the DPP
 * Semantics of the European Commission, © European Union, 2026, CC BY 4.0:
 * https://single-market-economy.ec.europa.eu/single-market/digital-product-passport/resources-documentation_en
 */
export type BatteryCode = { code: string; label: string };

/** The chemistries of a battery */
export const BATTERY_CHEMISTRIES: readonly BatteryCode[] = [
  { code: 'lead_acid', label: 'Pb - Lead-acid' },
  { code: 'nickel_cadmium', label: 'Ni-Cd - Nickel-cadmium' },
  { code: 'nickel_metal_hydride', label: 'Ni-MH - Nickel-metal hydride' },
  { code: 'lithium_ion_nmc', label: 'Li-ion NMC - Lithium ion NMC' },
  { code: 'lithium_ion_lfp', label: 'Li-ion LFP - Lithium ion LFP' },
  { code: 'lithium_ion_lmo', label: 'Li-ion LMO - Lithium ion LMO' },
  { code: 'lithium_ion_lco', label: 'Li-ion LCO - Lithium ion LCO' },
  { code: 'lithium_ion_nca', label: 'Li-ion NCA - Lithium ion NCA' },
  { code: 'lithium_metal', label: 'Li-metal - Lithium metal' },
  { code: 'sodium_ion', label: 'Na-ion - Sodium-ion' },
  { code: 'other_chemistry', label: 'Other battery chemistry' }
];

/** Critical raw materials, as listed in Annex II of Regulation (EU) 2024/1252 */
export const CRITICAL_RAW_MATERIALS: readonly BatteryCode[] = [
  { code: 'antimony', label: 'Antimony' },
  { code: 'arsenic', label: 'Arsenic' },
  {
    code: 'bauxite_alumina_aluminium',
    label: 'Bauxite/alumina/aluminium'
  },
  { code: 'baryte', label: 'Baryte' },
  { code: 'beryllium', label: 'Beryllium' },
  { code: 'bismuth', label: 'Bismuth' },
  { code: 'boron', label: 'Boron' },
  { code: 'cobalt', label: 'Cobalt' },
  { code: 'coking_coal', label: 'Coking coal' },
  { code: 'copper', label: 'Copper' },
  { code: 'feldspar', label: 'Feldspar' },
  { code: 'fluorspar', label: 'Fluorspar' },
  { code: 'gallium', label: 'Gallium' },
  { code: 'germanium', label: 'Germanium' },
  { code: 'hafnium', label: 'Hafnium' },
  { code: 'helium', label: 'Helium' },
  {
    code: 'heavy_rare_earth_elements',
    label: 'Heavy rare earth elements'
  },
  {
    code: 'light_rare_earth_elements',
    label: 'Light rare earth elements'
  },
  { code: 'lithium', label: 'Lithium' },
  { code: 'magnesium', label: 'Magnesium' },
  { code: 'manganese', label: 'Manganese' },
  { code: 'graphite', label: 'Graphite' },
  { code: 'nickel_battery_grade', label: 'Nickel – battery grade' },
  { code: 'niobium', label: 'Niobium' },
  { code: 'phosphate_rock', label: 'Phosphate rock' },
  { code: 'phosphorus', label: 'Phosphorus' },
  { code: 'platinum_group_metals', label: 'Platinum group metals' },
  { code: 'scandium', label: 'Scandium' },
  { code: 'silicon_metal', label: 'Silicon metal' },
  { code: 'strontium', label: 'Strontium' },
  { code: 'tantalum', label: 'Tantalum' },
  { code: 'titanium_metal', label: 'Titanium metal' },
  { code: 'tungsten', label: 'Tungsten' },
  { code: 'vanadium', label: 'Vanadium' },
  { code: 'none', label: 'No critical raw material' }
];

/** The symbols of Article 13(5) for what a battery contains */
export const CHEMICAL_SYMBOLS: readonly BatteryCode[] = [
  { code: 'cadmium_symbol', label: 'Cadmium (Cd)' },
  { code: 'lead_symbol', label: 'Lead (Pb)' },
  { code: 'none_symbol', label: 'None' }
];

/** The options of a select, as a list of its own. */
export const optionsOf = (codes: readonly BatteryCode[]) => codes.map(code => ({ ...code }));
