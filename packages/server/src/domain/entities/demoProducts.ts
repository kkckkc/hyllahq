import type { EntityStatus } from '@hyllahq/api-types/entitiesContract';

export const demoBrands = {
  Nordkap: 'Outdoor equipment designed for Nordic trails.',
  Solvik: 'Easy layers and everyday goods for the coast.',
  Fjällvik: 'Functional clothing for changing weather.',
  Kvarnby: 'Tools and storage for the home and garden.',
  Strandform: 'Practical containers for kitchens and travel.',
  Ängsro: 'Pantry staples and snacks for time outdoors.'
};

export const demoMaterials = {
  nylon: ['Ripstop nylon', 'A lightweight woven fabric with a reinforced grid.'],
  wool: ['Wool', 'A natural fibre used for insulating knitwear.'],
  linen: ['Linen', 'A breathable woven fibre derived from flax.'],
  cotton: ['Cotton', 'A soft plant fibre used in everyday textiles.'],
  polyester: ['Recycled polyester', 'A durable synthetic fibre made from recovered material.'],
  steel: ['Stainless steel', 'A corrosion-resistant metal for tools and containers.'],
  aluminium: ['Aluminium', 'A lightweight metal used for portable outdoor equipment.'],
  glass: ['Glass', 'A transparent, nonporous material for food storage.'],
  wood: ['Birch wood', 'A pale hardwood used for handles and shelving.'],
  cork: ['Cork', 'A resilient plant material used for grips and seals.']
} as const;

export const demoCatalogs = [
  { code: 'retail', label: 'Retail' },
  { code: 'trade', label: 'Trade' }
] as const;

export const demoFamilies = {
  apparel: 'Apparel',
  outdoor: 'Outdoor gear',
  home: 'Home and garden',
  pantry: 'Pantry'
};

type Colours = { colour: string; sizes: string[] }[];
type Family = keyof typeof demoFamilies | 'default';
type Category =
  | 'tops'
  | 'outerwear'
  | 'packs'
  | 'drinkware'
  | 'camping'
  | 'tools'
  | 'storage'
  | 'snacks'
  | 'drinks';
type Brand = keyof typeof demoBrands;
type Material = keyof typeof demoMaterials;

type DemoProduct = {
  name: string;
  sv: string;
  brand: Brand;
  status: EntityStatus;
  family: Family;
  category: Category;
  materials: Material[];
  colours: Colours;
};

const originals: DemoProduct[] = [
  {
    name: 'Trail Backpack 30L',
    sv: 'Vandringsryggsäck 30 l',
    brand: 'Nordkap',
    status: 'active',
    family: 'default',
    category: 'packs',
    materials: ['nylon', 'polyester'],
    colours: []
  },
  {
    name: 'Merino Crew Sweater',
    sv: 'Rundhalsad merinotröja',
    brand: 'Nordkap',
    status: 'active',
    family: 'apparel',
    category: 'tops',
    materials: ['wool'],
    colours: [
      { colour: 'black', sizes: ['s', 'm', 'l'] },
      { colour: 'red', sizes: ['s', 'm'] }
    ]
  },
  {
    name: 'Linen Summer Shirt',
    sv: 'Sommarskjorta i linne',
    brand: 'Solvik',
    status: 'draft',
    family: 'apparel',
    category: 'tops',
    materials: ['linen'],
    colours: [{ colour: 'blue', sizes: ['m'] }]
  },
  {
    name: 'Insulated Water Bottle',
    sv: 'Isolerad vattenflaska',
    brand: 'Solvik',
    status: 'draft',
    family: 'default',
    category: 'drinkware',
    materials: ['steel', 'cork'],
    colours: []
  },
  {
    name: 'Canvas Tote Bag 2023',
    sv: 'Tygkasse i canvas 2023',
    brand: 'Nordkap',
    status: 'archived',
    family: 'default',
    category: 'packs',
    materials: ['cotton'],
    colours: []
  }
];

type Range = Pick<DemoProduct, 'brand' | 'family' | 'category' | 'materials'> & {
  name: string;
  sv: string;
  models: string[];
};

const ranges: Range[] = [
  {
    name: 'Everyday T-shirt',
    sv: 'Vardags-t-shirt',
    brand: 'Solvik',
    family: 'apparel',
    category: 'tops',
    materials: ['cotton'],
    models: [
      'Aster',
      'Björk',
      'Clover',
      'Dahlia',
      'Heather',
      'Iris',
      'Linden',
      'Mallow',
      'Pine',
      'Willow'
    ]
  },
  {
    name: 'Wind Shell',
    sv: 'Vindjacka',
    brand: 'Fjällvik',
    family: 'apparel',
    category: 'outerwear',
    materials: ['polyester', 'nylon'],
    models: [
      'Abisko',
      'Höga Kusten',
      'Kebnekaise',
      'Kungsleden',
      'Lofoten',
      'Norrsken',
      'Rondane',
      'Sarek',
      'Tiveden',
      'Åre'
    ]
  },
  {
    name: 'Summit Daypack',
    sv: 'Dagsryggsäck',
    brand: 'Nordkap',
    family: 'outdoor',
    category: 'packs',
    materials: ['nylon', 'polyester'],
    models: ['8 L', '10 L', '12 L', '14 L', '16 L', '18 L', '20 L', '22 L', '24 L', '26 L']
  },
  {
    name: 'Coast Vacuum Flask',
    sv: 'Termosflaska',
    brand: 'Strandform',
    family: 'outdoor',
    category: 'drinkware',
    materials: ['steel'],
    models: [
      '250 mL',
      '300 mL',
      '350 mL',
      '400 mL',
      '450 mL',
      '500 mL',
      '600 mL',
      '750 mL',
      '1 L',
      '1.2 L'
    ]
  },
  {
    name: 'Camp Cook Pot',
    sv: 'Friluftsgryta',
    brand: 'Nordkap',
    family: 'outdoor',
    category: 'camping',
    materials: ['aluminium', 'steel'],
    models: [
      '450 mL',
      '550 mL',
      '650 mL',
      '800 mL',
      '1 L',
      '1.2 L',
      '1.5 L',
      '1.8 L',
      '2 L',
      '2.5 L'
    ]
  },
  {
    name: 'Stack Pantry Jar',
    sv: 'Stapelbar skafferiburk',
    brand: 'Strandform',
    family: 'home',
    category: 'storage',
    materials: ['glass', 'cork'],
    models: [
      '100 mL',
      '150 mL',
      '200 mL',
      '300 mL',
      '400 mL',
      '500 mL',
      '750 mL',
      '1 L',
      '1.5 L',
      '2 L'
    ]
  },
  {
    name: 'Birch Wall Shelf',
    sv: 'Vägghylla i björk',
    brand: 'Kvarnby',
    family: 'home',
    category: 'storage',
    materials: ['wood', 'steel'],
    models: [
      '20 cm',
      '25 cm',
      '30 cm',
      '35 cm',
      '40 cm',
      '50 cm',
      '60 cm',
      '70 cm',
      '80 cm',
      '90 cm'
    ]
  },
  {
    name: 'Garden Hand Fork',
    sv: 'Handkultivator',
    brand: 'Kvarnby',
    family: 'home',
    category: 'tools',
    materials: ['steel', 'wood'],
    models: [
      '12 cm',
      '14 cm',
      '16 cm',
      '18 cm',
      '20 cm',
      '22 cm',
      '24 cm',
      '26 cm',
      '28 cm',
      '30 cm'
    ]
  },
  {
    name: 'Trail Oat Bites',
    sv: 'Havrebitar',
    brand: 'Ängsro',
    family: 'pantry',
    category: 'snacks',
    materials: [],
    models: ['30 g', '40 g', '50 g', '60 g', '75 g', '90 g', '100 g', '120 g', '150 g', '200 g']
  },
  {
    name: 'Forest Berry Tea',
    sv: 'Skogsbärste',
    brand: 'Ängsro',
    family: 'pantry',
    category: 'drinks',
    materials: [],
    models: ['15 g', '20 g', '25 g', '30 g', '40 g', '50 g', '60 g', '75 g', '100 g', '150 g']
  }
];

const generated = ranges.flatMap(({ models, name, sv, ...range }) =>
  models.map(
    (model, index): DemoProduct => ({
      ...range,
      name: `${name} ${model}`,
      sv: `${sv} ${model}`,
      status: index === 9 ? 'archived' : index < 2 ? 'draft' : 'active',
      colours:
        range.family === 'apparel' && index % 2 === 0
          ? [
              { colour: 'black', sizes: ['s', 'm', 'l'] },
              { colour: range.category === 'outerwear' ? 'green' : 'blue', sizes: ['m', 'l'] }
            ]
          : []
    })
  )
);

const recordCount = ({ colours }: DemoProduct) =>
  1 + colours.reduce((count, colour) => count + 1 + colour.sizes.length, 0);

export const demoItemId = (index: number) => `ITEM-${String(index + 1).padStart(4, '0')}`;

const withErpIds = (products: DemoProduct[]) => {
  let offset = 0;
  return products.map(product => {
    const erpId = demoItemId(offset);
    offset += recordCount(product);
    return { ...product, erpId };
  });
};

export type SeedDataset = 'test' | 'demo';

// The original trees cover the test scenarios and keep their ERP identifiers in both datasets.
export const testProducts = withErpIds(originals);
export const demoProducts = withErpIds([...originals, ...generated]);
