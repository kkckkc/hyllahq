import type { en } from '../en/messages';
import type { Translation } from '../translation';

export const categories: Translation<typeof en.categories> = {
  newCategoryTree: 'Nytt kategoriträd',
  treesAreIndependentAProduct:
    'Träden är oberoende av varandra. En produkt kan ligga i kategorier i hur många som helst. Kanaler väljer vilka träd de använder, och ett träd i en katalog kan bara användas av den katalogens kanaler.',
  thisIsTheMasterTaxonomy: 'Det här är huvudtaxonomin',
  noneSharedByTheWhole: 'Ingen, delas av hela arbetsytan',
  newCategory: 'Ny kategori',
  categoriesAreForNavigationMoving:
    'Kategorier är till för navigering. Flyttar du en kategori följer allt under den med.',
  parent: 'Överordnad',
  topLevel: 'Översta nivån',
  thisCategoryDoesNotExist: 'Kategorin finns inte.',
  addChild: 'Lägg till underkategori',
  noChildCategories: 'Inga underkategorier.',
  childCategories: 'Underkategorier',
  delete2: 'Radera {{category}}?',
  onlyACategoryWithoutChildren:
    'Bara en kategori utan underkategorier och placerade entiteter kan raderas.',
  noCategoryTreesYetCreate:
    'Inga kategoriträd ännu. Skapa först huvudtaxonomin och sedan ett träd för varje kanal eller återförsäljare.',
  thisTreeIsEmpty: 'Trädet är tomt.',
  categoriesSelectOneInThe: '{{total}} kategorier. Välj en i trädet för att visa den.',
  delete3: 'Radera {{current}}?',
  theTreeAndAllOf: 'Trädet och alla dess kategorier raderas.',
  masterTaxonomy: 'Huvudtaxonomi',
  catalogScope: 'Katalog: {{catalog}}',
  wholeWorkspace: 'Hela arbetsytan',
  scopeUsedBy: '{{scope}} · Används av {{channels}}',
  expand: 'Visa underkategorier till {{category}}',
  collapse: 'Dölj underkategorier till {{category}}'
};
