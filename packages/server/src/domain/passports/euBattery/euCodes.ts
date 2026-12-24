/**
 * Code lists of the Commission's battery passport, release 2.0.0. `eu` is the code in that passport;
 * `code` is that of the option here, where codes are in snake case.
 */
export type EuCode = { code: string; eu: string; label: string };

/** The chemistries of a battery */
export const BATTERY_CHEMISTRIES: readonly EuCode[] = [
  { code: 'lead_acid', eu: 'leadAcid', label: 'Pb - Lead-acid' },
  { code: 'nickel_cadmium', eu: 'nickelCadmium', label: 'Ni-Cd - Nickel-cadmium' },
  { code: 'nickel_metal_hydride', eu: 'nickelMetalHydride', label: 'Ni-MH - Nickel-metal hydride' },
  { code: 'lithium_ion_nmc', eu: 'lithiumIonNMC', label: 'Li-ion NMC - Lithium ion NMC' },
  { code: 'lithium_ion_lfp', eu: 'lithiumIonLFP', label: 'Li-ion LFP - Lithium ion LFP' },
  { code: 'lithium_ion_lmo', eu: 'lithiumIonLMO', label: 'Li-ion LMO - Lithium ion LMO' },
  { code: 'lithium_ion_lco', eu: 'lithiumIonLCO', label: 'Li-ion LCO - Lithium ion LCO' },
  { code: 'lithium_ion_nca', eu: 'lithiumIonNCA', label: 'Li-ion NCA - Lithium ion NCA' },
  { code: 'lithium_metal', eu: 'lithiumMetal', label: 'Li-metal - Lithium metal' },
  { code: 'sodium_ion', eu: 'sodiumIon', label: 'Na-ion - Sodium-ion' },
  { code: 'other_chemistry', eu: 'otherChemistry', label: 'Other battery chemistry' }
];

/** Critical raw materials, as listed in Annex II of Regulation (EU) 2024/1252 */
export const CRITICAL_RAW_MATERIALS: readonly EuCode[] = [
  { code: 'antimony', eu: 'antimony', label: 'Antimony' },
  { code: 'arsenic', eu: 'arsenic', label: 'Arsenic' },
  {
    code: 'bauxite_alumina_aluminium',
    eu: 'bauxiteAluminaAluminium',
    label: 'Bauxite/alumina/aluminium'
  },
  { code: 'baryte', eu: 'baryte', label: 'Baryte' },
  { code: 'beryllium', eu: 'beryllium', label: 'Beryllium' },
  { code: 'bismuth', eu: 'bismuth', label: 'Bismuth' },
  { code: 'boron', eu: 'boron', label: 'Boron' },
  { code: 'cobalt', eu: 'cobalt', label: 'Cobalt' },
  { code: 'coking_coal', eu: 'cokingCoal', label: 'Coking coal' },
  { code: 'copper', eu: 'copper', label: 'Copper' },
  { code: 'feldspar', eu: 'feldspar', label: 'Feldspar' },
  { code: 'fluorspar', eu: 'fluorspar', label: 'Fluorspar' },
  { code: 'gallium', eu: 'gallium', label: 'Gallium' },
  { code: 'germanium', eu: 'germanium', label: 'Germanium' },
  { code: 'hafnium', eu: 'hafnium', label: 'Hafnium' },
  { code: 'helium', eu: 'helium', label: 'Helium' },
  {
    code: 'heavy_rare_earth_elements',
    eu: 'heavyRareEarthElements',
    label: 'Heavy rare earth elements'
  },
  {
    code: 'light_rare_earth_elements',
    eu: 'lightRareEarthElements',
    label: 'Light rare earth elements'
  },
  { code: 'lithium', eu: 'lithium', label: 'Lithium' },
  { code: 'magnesium', eu: 'magnesium', label: 'Magnesium' },
  { code: 'manganese', eu: 'manganese', label: 'Manganese' },
  { code: 'graphite', eu: 'graphite', label: 'Graphite' },
  { code: 'nickel_battery_grade', eu: 'nickelBatteryGrade', label: 'Nickel – battery grade' },
  { code: 'niobium', eu: 'niobium', label: 'Niobium' },
  { code: 'phosphate_rock', eu: 'phosphateRock', label: 'Phosphate rock' },
  { code: 'phosphorus', eu: 'phosphorus', label: 'Phosphorus' },
  { code: 'platinum_group_metals', eu: 'platinumGroupMetals', label: 'Platinum group metals' },
  { code: 'scandium', eu: 'scandium', label: 'Scandium' },
  { code: 'silicon_metal', eu: 'siliconMetal', label: 'Silicon metal' },
  { code: 'strontium', eu: 'strontium', label: 'Strontium' },
  { code: 'tantalum', eu: 'tantalum', label: 'Tantalum' },
  { code: 'titanium_metal', eu: 'titaniumMetal', label: 'Titanium metal' },
  { code: 'tungsten', eu: 'tungsten', label: 'Tungsten' },
  { code: 'vanadium', eu: 'vanadium', label: 'Vanadium' },
  { code: 'none', eu: 'none', label: 'No critical raw material' }
];

/** The symbols of Article 13(5) for what a battery contains */
export const CHEMICAL_SYMBOLS: readonly EuCode[] = [
  { code: 'cadmium_symbol', eu: 'cadmiumSymbol', label: 'Cadmium (Cd)' },
  { code: 'lead_symbol', eu: 'leadSymbol', label: 'Lead (Pb)' },
  { code: 'none_symbol', eu: 'noneSymbol', label: 'None' }
];

/** The options of a select, without the codes of the Commission. */
export const optionsOf = (codes: readonly EuCode[]) =>
  codes.map(({ code, label }) => ({ code, label }));

/** The Commission's code of an option; an option that is not in the list stays as it is. */
export const euCodeOf = (codes: readonly EuCode[], option: unknown) =>
  codes.find(({ code }) => code === option)?.eu ?? option;
