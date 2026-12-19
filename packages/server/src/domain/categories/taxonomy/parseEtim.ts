import { SaxesParser } from 'saxes';
import {
  checkId,
  type EtimCatalog,
  type ParsedCategory,
  type ParsedTaxonomy,
  parentsFirst,
  TaxonomyFileError
} from './parsedTaxonomy';

type Labels = { labels: Map<string, string>; abbreviations: Map<string, string> };
type Entity = Labels & { code: string; group: string | null };
type ClassFeature = EtimCatalog['classFeatures'][number];

const CHUNK = 64 * 1024;
const FEATURE_TYPES = new Set(['A', 'N', 'L', 'R']);
const LABEL_ELEMENTS = new Set(['description', 'name', 'translation', 'text']);
const ABBREVIATION_ELEMENTS = new Set(['abbreviation', 'symbol']);

const attribute = (attributes: Record<string, unknown>, ...names: string[]) => {
  for (const name of names) {
    const value = attributes[name];
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return null;
};

const pick = (labels: Map<string, string>, language: string) =>
  labels.get(language) ??
  labels.get(language.slice(0, 2)) ??
  labels.get('en') ??
  [...labels.values()][0] ??
  null;

const newEntity = (code: string, group: string | null): Entity => ({
  code,
  group,
  labels: new Map(),
  abbreviations: new Map()
});

/**
 * Reads an ETIM release in the ETIM IXF format (XML, version 6 and later): groups, classes, and the
 * features, values and units each class holds. Groups and classes become the categories, the rest the
 * catalog. Names are matched without regard to case or namespace, and labels are read in the language
 * asked for, then English, then whichever the file holds first.
 */
export const parseEtimRelease = (text: string, language = 'en'): ParsedTaxonomy => {
  const groups = new Map<string, Entity>();
  const classes = new Map<string, Entity>();
  const units = new Map<string, Entity>();
  const features = new Map<string, Entity>();
  const values = new Map<string, Entity>();
  const classFeatures: ClassFeature[] = [];
  let duplicates = 0;
  let version: string | null = null;

  const open: string[] = [];
  const languages: (string | null)[] = [];
  let current: Entity | null = null;
  let currentClass: Entity | null = null;
  let classFeature: ClassFeature | null = null;
  let content = '';

  const section = () => open[1] ?? '';
  const languageHere = () => languages.findLast(item => item !== null) ?? 'en';
  const tables: Record<string, Map<string, Entity>> = {
    groups,
    units,
    features,
    values
  };

  const parser = new SaxesParser({ xmlns: false });
  parser.on('error', error => {
    throw new TaxonomyFileError(`The file is not valid XML: ${error.message}`);
  });
  parser.on('opentag', tag => {
    const name = tag.name.replace(/^.*:/, '').toLowerCase();
    open.push(name);
    languages.push(attribute(tag.attributes, 'language', 'lang', 'xml:lang'));
    content = '';
    const code = attribute(tag.attributes, 'code', 'id');
    const depth = open.length;
    if (depth === 1) version = attribute(tag.attributes, 'version');
    if (depth === 2 && name === 'version') return;

    if (section() === 'classes') {
      if (depth === 3 && name === 'class' && code !== null) {
        currentClass = newEntity(
          checkId(code, true),
          attribute(tag.attributes, 'group', 'groupcode', 'group_code')
        );
        current = currentClass;
        if (classes.has(code)) duplicates++;
        else classes.set(code, currentClass);
      } else if (currentClass && name === 'feature' && code !== null) {
        const type = (attribute(tag.attributes, 'type') ?? 'A').toUpperCase();
        classFeature = {
          classCode: currentClass.code,
          featureCode: code,
          type: FEATURE_TYPES.has(type) ? (type as ClassFeature['type']) : 'A',
          unitCode: attribute(tag.attributes, 'unit', 'unitcode'),
          sortOrder: classFeatures.filter(item => item.classCode === currentClass!.code).length,
          valueCodes: []
        };
      } else if (classFeature && name === 'value' && code !== null) {
        classFeature.valueCodes.push(code);
      } else if (classFeature && name === 'unit' && code !== null) {
        classFeature.unitCode = code;
      }
      return;
    }
    if (depth === 3 && code !== null && section() in tables) {
      current = newEntity(code, null);
      const table = tables[section()]!;
      if (table.has(code)) duplicates++;
      else table.set(code, current);
    }
  });
  const collect = (value: string) => {
    content += value;
  };
  parser.on('text', collect);
  parser.on('cdata', collect);
  parser.on('closetag', () => {
    const name = open.pop()!;
    const lang = languageHere();
    languages.pop();
    const value = content.trim();
    content = '';
    if (open.length === 1 && name === 'version' && value !== '') {
      version ??= value;
      return;
    }
    if (open.length === 1 && name === 'header') return;
    if (value !== '' && current && classFeature === null) {
      if (LABEL_ELEMENTS.has(name) && !current.labels.has(lang)) current.labels.set(lang, value);
      if (ABBREVIATION_ELEMENTS.has(name) && !current.abbreviations.has(lang)) {
        current.abbreviations.set(lang, value);
      }
    }
    if (name === 'feature' && classFeature) {
      classFeatures.push(classFeature);
      classFeature = null;
    } else if (name === 'class' && open.length === 2) {
      currentClass = null;
      current = null;
    } else if (open.length === 2) {
      current = null;
    }
  });
  for (let start = 0; start < text.length; start += CHUNK) {
    parser.write(text.slice(start, start + CHUNK));
  }
  parser.close();

  if (classes.size === 0) {
    throw new TaxonomyFileError('The file holds no ETIM classes. Use an ETIM IXF release (XML).');
  }
  const label = (entity: Entity) => (pick(entity.labels, language) ?? entity.code).slice(0, 200);
  const categories: ParsedCategory[] = [
    ...[...groups.values()].map(group => ({
      externalId: checkId(group.code, true),
      parentId: null,
      label: label(group)
    })),
    ...[...classes.values()].map(item => ({
      externalId: item.code,
      parentId: item.group !== null && groups.has(item.group) ? item.group : null,
      label: label(item)
    }))
  ];
  const known = new Set(classes.keys());
  return {
    version,
    categories: parentsFirst(categories),
    duplicates,
    etim: {
      units: [...units.values()].map(unit => ({
        code: unit.code,
        label: label(unit),
        abbreviation: pick(unit.abbreviations, language) ?? label(unit)
      })),
      features: [...features.values()].map(feature => ({
        code: feature.code,
        label: label(feature)
      })),
      values: [...values.values()].map(item => ({ code: item.code, label: label(item) })),
      classFeatures: classFeatures.filter(item => known.has(item.classCode))
    }
  };
};
