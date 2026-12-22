import { codeFromLabel } from '@hyllahq/api-types/codeFromLabel';
import {
  isUnitInFamily,
  type MeasurementFamily,
  measurementFamilies
} from '@hyllahq/api-types/measurementUnits';
import type { ModelDraft } from '@hyllahq/api-types/modelProposalContract';
import type { ModelDocument, ModelItem } from '@hyllahq/api-types/modelTransferContract';
import type { ModelAnswer } from './llmModeller';
import type { ColumnProfile } from './sampleProfile';

type Answered = ModelAnswer['attributes'][number];
type Option = { code: string; label: string; retired?: boolean };
type DraftGroup = ModelDraft['groups'][number];
type DraftAttribute = ModelDraft['attributes'][number];

const MAX_CODE = 64;

/** Hands out codes that nothing else has. */
const codesBeside = (taken: Iterable<string>) => {
  const used = new Set(taken);
  return (wanted: string, fallback: string) => {
    const base = codeFromLabel(wanted) || codeFromLabel(fallback) || 'item';
    let code = base;
    for (let n = 2; used.has(code); n++) {
      const suffix = `_${n}`;
      code = `${base.slice(0, MAX_CODE - suffix.length)}${suffix}`;
    }
    used.add(code);
    return code;
  };
};

/** The values in the cells of a column: those of a multi-select list several. */
const itemsIn = (values: readonly string[], multiple: boolean) =>
  multiple
    ? [...new Set(values.flatMap(value => value.split(/[|;,]/)).map(item => item.trim()))].filter(
        item => item !== ''
      )
    : [...values];

/** An option for each value; values that differ only in case share one. */
const optionsOf = (values: readonly string[]) => {
  const next = codesBeside([]);
  const byValue = new Map<string, Option>();
  for (const value of values) {
    const key = value.toLowerCase();
    if (!byValue.has(key)) {
      byValue.set(key, { code: next(value, 'option'), label: value.slice(0, 200) });
    }
  }
  return [...byValue.values()];
};

const valueMap = (values: readonly string[], options: readonly Option[]) => {
  const byName = new Map(
    options
      .filter(option => !option.retired)
      .flatMap(option => [
        [option.label.toLowerCase(), option.code] as const,
        [option.code, option.code] as const
      ])
  );
  const unknown: string[] = [];
  const map: Record<string, string> = {};
  for (const value of values) {
    const code = byName.get(value.slice(0, 200).toLowerCase());
    if (code === undefined) unknown.push(value);
    else map[value] = code;
  }
  return { map, unknown };
};

/**
 * The draft a person reviews, from what the model chose. Whatever can be worked out from the file
 * or the workspace is: codes, options, decimals, and whether something is there already.
 */
export const draftFromAnswer = (
  answer: ModelAnswer,
  profiles: readonly ColumnProfile[],
  current: ModelDocument
): { draft: ModelDraft; notes: string[] } => {
  const notes = [...answer.notes];
  const existingTypes = new Map((current.entity_types ?? []).map(type => [type.code, type]));
  const existingGroups = new Map((current.attribute_groups ?? []).map(g => [g.code, g]));
  const existingAttributes = new Map((current.attributes ?? []).map(a => [a.code, a]));
  const profileOf = new Map(profiles.map(profile => [profile.column, profile]));

  // Entity types
  const typeCodes = new Map<string, string>();
  const nextType = codesBeside(existingTypes.keys());
  const entityTypes: ModelDraft['entity_types'] = [];
  for (const type of answer.entity_types) {
    if (typeCodes.has(type.code)) continue;
    const mine = existingTypes.get(type.code);
    if (mine && mine.plugin !== null) {
      notes.push(`${mine.label} comes from a plugin and cannot be extended`);
      continue;
    }
    const code = mine?.code ?? nextType(type.code, type.label);
    typeCodes.set(type.code, code);
    entityTypes.push({
      code,
      label: mine?.label ?? type.label,
      existing: mine !== undefined,
      reference: type.reference
    });
  }
  /** A type by the code the model used, which may be one it did not list as it exists. */
  const typeOf = (raw: string | null | undefined) => {
    if (!raw) return undefined;
    const known = typeCodes.get(raw);
    if (known !== undefined) return known;
    const mine = existingTypes.get(raw);
    if (!mine || mine.plugin !== null) return undefined;
    typeCodes.set(raw, raw);
    entityTypes.push({ code: raw, label: mine.label, existing: true, reference: false });
    return raw;
  };
  const main =
    typeOf(answer.main.entity_type) ??
    (entityTypes.find(type => !type.reference) ?? entityTypes[0])?.code;
  if (main === undefined) throw new Error('The model proposed no entity type');
  const mainType = entityTypes.find(type => type.code === main)!;
  mainType.reference = false;

  // Families
  const familyCodes = new Map<string, string>();
  const families: ModelDraft['families'] = [];
  const existingFamilies = new Map(
    (current.families ?? []).map(family => [`${family.entity_type}/${family.code}`, family])
  );
  const nextFamily = new Map<string, ReturnType<typeof codesBeside>>();
  const familyOf = (type: string, raw: string) => {
    const known = familyCodes.get(`${type}/${raw}`);
    if (known !== undefined) return known;
    const mine = existingFamilies.get(`${type}/${raw}`);
    if (!mine) return undefined;
    familyCodes.set(`${type}/${raw}`, raw);
    families.push({ entity_type: type, code: raw, label: mine.label, existing: true });
    return raw;
  };
  for (const family of answer.families) {
    const type = typeOf(family.entity_type);
    if (type === undefined || familyOf(type, family.code) !== undefined) continue;
    // Every type has a default family, which comes with it
    if (family.code === 'default') continue;
    if (!nextFamily.has(type)) {
      nextFamily.set(
        type,
        codesBeside([
          'default',
          ...(current.families ?? []).filter(f => f.entity_type === type).map(f => f.code)
        ])
      );
    }
    const code = nextFamily.get(type)!(family.code, family.label);
    familyCodes.set(`${type}/${family.code}`, code);
    families.push({ entity_type: type, code, label: family.label, existing: false });
  }

  // Groups
  const nextGroup = codesBeside(existingGroups.keys());
  const groupCodes = new Map<string, DraftGroup>();
  const groups: DraftGroup[] = [];
  const addGroup = (group: DraftGroup) => {
    groups.push(group);
    return group;
  };
  for (const group of answer.groups) {
    const type = typeOf(group.entity_type);
    if (type === undefined) {
      notes.push(`The group ${group.label} was left out, as it belongs to no entity type`);
      continue;
    }
    if (groupCodes.has(group.code)) continue;
    const mine = existingGroups.get(group.code);
    const usable =
      mine !== undefined &&
      (mine.scope.kind === 'global' ||
        (mine.scope.kind === 'entity_type' && mine.scope.code === type));
    const included = group.families.flatMap(raw => familyOf(type, raw) ?? []);
    groupCodes.set(
      group.code,
      addGroup({
        code: usable ? mine.code : nextGroup(group.code, group.label),
        label: usable ? mine.label : group.label,
        existing: usable,
        entity_type: type,
        families: [...new Set(included)]
      })
    );
  }
  /** A group for every family of a type, made when there is none yet. */
  const baseGroup = (type: string) =>
    groups.find(g => g.entity_type === type && g.families.length === 0 && !g.existing) ??
    addGroup({
      code: nextGroup(`${type}_general`, 'general'),
      label: `${entityTypes.find(candidate => candidate.code === type)!.label}`,
      existing: false,
      entity_type: type,
      families: []
    });

  // Attributes
  const nextAttribute = codesBeside(existingAttributes.keys());
  const attributes: DraftAttribute[] = [];
  const attributeByRaw = new Map<string, DraftAttribute>();
  const typesOfGroups = (codes: readonly string[]) =>
    new Set(codes.map(code => groups.find(group => group.code === code)!.entity_type));
  const alreadyIn = (mine: ModelItem<'attributes'>, group: DraftGroup) =>
    mine.groups.includes(group.code) ||
    (existingTypes.get(group.entity_type)?.base_groups.some(g => mine.groups.includes(g)) ?? false);

  /** The attribute of the workspace that a proposed one means, if it can be used as proposed. */
  const reusable = (proposed: Answered, types: ReadonlySet<string>) => {
    const mine = existingAttributes.get(proposed.code);
    if (!mine || mine.archived || mine.type !== proposed.type) return undefined;
    const { scope } = mine;
    if (scope.kind === 'family') return undefined;
    if (scope.kind === 'entity_type' && [...types].some(type => type !== scope.code)) {
      return undefined;
    }
    if (mine.type !== 'entity_reference') return mine;
    const target = typeOf(proposed.target);
    const targets = (mine.config as { entity_types?: string[] }).entity_types ?? [];
    return target === undefined || targets.includes(target) ? mine : undefined;
  };

  const columnsOf = (raw: string) =>
    answer.columns.flatMap(item =>
      item.attribute === raw ? [profileOf.get(item.column)!].filter(Boolean) : []
    );

  /** The type and settings of a new attribute; a type that cannot be set up becomes a simpler one. */
  const typed = (proposed: Answered): Pick<DraftAttribute, 'type' | 'config'> => {
    const { type, label } = proposed;
    const columns = columnsOf(proposed.code);
    const text = { type: 'text', config: {} };
    if (type === 'number' || type === 'measurement') {
      const decimals = columns.reduce((most, { decimals }) => Math.max(most, decimals), 0);
      const number = {
        type: 'number',
        config: {
          decimals: columns.length > 0 && columns.every(c => c.kind === 'number') ? decimals : 2
        }
      };
      if (type === 'number') return number;
      const family = proposed.unit_family ?? '';
      const unit = proposed.unit ?? '';
      if (
        Object.hasOwn(measurementFamilies, family) &&
        isUnitInFamily(family as MeasurementFamily, unit)
      ) {
        return { type, config: { family, default_unit: unit } };
      }
      notes.push(`${label} became a number, as its unit is not one that measurements have`);
      return number;
    }
    if (type === 'select' || type === 'multi_select') {
      if (columns.length === 0 || columns.some(column => column.values === null)) {
        notes.push(`${label} became text, as it has no values or too many for a list of options`);
        return text;
      }
      const values = columns.flatMap(c => itemsIn(c.values ?? [], type === 'multi_select'));
      if (values.length === 0) {
        notes.push(`${label} became text, as the sample has no values to make options of`);
        return text;
      }
      return { type, config: { options: optionsOf(values) } };
    }
    if (type === 'price') {
      const currencies = [...new Set(proposed.currencies)].filter(c => /^[A-Z]{3}$/.test(c));
      return { type, config: currencies.length > 0 ? { currencies } : {} };
    }
    if (type === 'entity_reference') {
      const target = typeOf(proposed.target);
      if (target === undefined) {
        notes.push(`${label} became text, as it pointed to an entity type that is not proposed`);
        return text;
      }
      return { type, config: { entity_types: [target], multiple: proposed.multiple } };
    }
    return { type, config: {} };
  };

  const addAttribute = (proposed: Answered, wanted: DraftGroup[]) => {
    const placed = wanted.length > 0 ? wanted : [baseGroup(main)];
    const mine = reusable(proposed, typesOfGroups(placed.map(group => group.code)));
    const attribute: DraftAttribute = mine
      ? {
          code: mine.code,
          label: mine.label,
          description: mine.description,
          type: mine.type,
          config: mine.config,
          localizable: mine.localizable,
          key_attribute: mine.key_attribute,
          groups: placed.filter(group => !alreadyIn(mine, group)).map(group => group.code),
          existing: true
        }
      : {
          code: nextAttribute(proposed.code, proposed.label),
          label: proposed.label,
          description: proposed.description,
          ...typed(proposed),
          localizable: proposed.localizable,
          key_attribute: proposed.title,
          groups: placed.map(group => group.code),
          existing: false
        };
    attributes.push(attribute);
    // Keep the model's column mapping if a synthesized attribute uses the same raw code.
    if (!attributeByRaw.has(proposed.code)) attributeByRaw.set(proposed.code, attribute);
    return attribute;
  };
  for (const proposed of answer.attributes) {
    if (attributeByRaw.has(proposed.code)) continue;
    addAttribute(
      proposed,
      [...new Set(proposed.groups)].flatMap(raw => groupCodes.get(raw) ?? [])
    );
  }

  // A reference entity needs a name to be told by, and something that points to it
  const plain = {
    description: '',
    localizable: false,
    title: false,
    groups: [],
    currencies: [],
    multiple: false
  };
  for (const type of entityTypes.filter(type => type.reference && !type.existing)) {
    const own = new Set(groups.filter(g => g.entity_type === type.code).map(g => g.code));
    const named = attributes.some(
      a => a.type === 'text' && a.key_attribute && a.groups.some(code => own.has(code))
    );
    if (!named) {
      const shared = attributes.find(a => a.code === 'name' && a.type === 'text');
      const mine = existingAttributes.get('name');
      const global =
        shared && (!shared.existing || (mine && mine.scope.kind !== 'entity_type'))
          ? shared
          : undefined;
      if (global) global.groups = [...global.groups, baseGroup(type.code).code];
      else {
        addAttribute({ ...plain, code: 'name', label: 'Name', type: 'text', title: true }, [
          baseGroup(type.code)
        ]);
      }
    }
    const pointed = attributes.some(
      a =>
        a.type === 'entity_reference' &&
        ((a.config as { entity_types?: string[] }).entity_types ?? []).includes(type.code)
    );
    if (!pointed) {
      addAttribute(
        {
          ...plain,
          code: type.code,
          label: type.label,
          type: 'entity_reference',
          target: type.code
        },
        [baseGroup(main)]
      );
    }
  }

  // Columns
  const locales = (current.locales ?? []).filter(locale => locale.enabled);
  const mainLocale = (locales.find(locale => locale.fallback_code === null) ?? locales[0])?.code;
  const localeOf = (raw: string | null | undefined) =>
    raw ? locales.find(l => l.code.toLowerCase() === raw.toLowerCase())?.code : mainLocale;
  const columns: ModelDraft['columns'] = profiles.map(profile => {
    const item = answer.columns.find(candidate => candidate.column === profile.column);
    const attribute = item?.attribute ? attributeByRaw.get(item.attribute) : undefined;
    const choice = attribute?.type === 'select' || attribute?.type === 'multi_select';
    let map: Record<string, string> | null = null;
    if (attribute && choice && profile.values !== null) {
      const values = itemsIn(profile.values, attribute.type === 'multi_select');
      const { options } = attribute.config as { options: Option[] };
      const mapped = valueMap(values, options);
      map = mapped.map;
      if (mapped.unknown.length > 0) {
        notes.push(
          `${attribute.label} has no option for: ${mapped.unknown.slice(0, 10).join(', ')}${mapped.unknown.length > 10 ? ' …' : ''}`
        );
      }
    }
    return {
      column: profile.column,
      attribute: attribute?.code ?? null,
      locale: attribute?.localizable ? (localeOf(item?.locale) ?? null) : null,
      samples: profile.samples,
      value_map: map
    };
  });

  /** Whether the workspace already includes the group everywhere the draft does. */
  const isLinked = ({ code, entity_type, families: included }: DraftGroup) => {
    if (existingTypes.get(entity_type)?.base_groups.includes(code)) return true;
    return (
      included.length > 0 &&
      included.every(family =>
        existingFamilies.get(`${entity_type}/${family}`)?.groups.includes(code)
      )
    );
  };

  const identifier = answer.main.identifier_column;
  const system = codeFromLabel(answer.main.identifier_system ?? '') || 'import';
  const sources = codesBeside((current.import_sources ?? []).map(source => source.code));
  const sourceCode = sources(system.slice(0, 40), 'import');
  const family = answer.main.family ? familyOf(main, answer.main.family) : undefined;
  return {
    draft: {
      entity_types: entityTypes,
      families,
      // An existing group that nothing is added to has nothing to say
      groups: groups.filter(
        group =>
          !group.existing || attributes.some(a => a.groups.includes(group.code)) || !isLinked(group)
      ),
      attributes,
      columns,
      import_source: identifier
        ? {
            code: sourceCode,
            name: answer.main.identifier_system ?? mainType.label,
            match: { column: identifier, system },
            create: { entity_type: main, family: family ?? 'default' }
          }
        : null
    },
    notes
  };
};
