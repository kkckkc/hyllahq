import { identifierTypeCodeSchema } from '@hyllahq/api-types/identifierTypes';
import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import type { ModelDraft, UnmappedColumn } from '@hyllahq/api-types/modelProposalContract';
import {
  MODEL_FORMAT,
  MODEL_VERSION,
  type ModelDocument,
  type ModelItem
} from '@hyllahq/api-types/modelTransferContract';
import { effectiveAttributeIds } from '../entities/familyRules';
import type { ModelProblem } from '../modelTransfer/diffModel';
import { cellToValue } from '../transfers/csvValues';

const TAKEN = 'The workspace already has something with this code';

const nextOrder = (items: readonly { sort_order: number }[]) =>
  items.reduce((last, item) => Math.max(last, item.sort_order), -1) + 1;

const union = (mine: readonly string[], added: readonly string[]) => [
  ...new Set([...mine, ...added])
];

type SourceColumn = ModelItem<'import_sources'>['columns'][number];
type Attribute = Pick<ModelItem<'attributes'>, 'type' | 'config' | 'localizable'>;

/** Why the sampled cells cannot be imported as values of the attribute, if they cannot. */
const cellProblem = (
  attribute: Attribute,
  column: ModelDraft['columns'][number]
): UnmappedColumn['reason'] | null => {
  if (attribute.type === 'entity_reference') return 'reference';
  if (attribute.localizable && column.locale === null) return 'no_locale';
  const type = findAttributeType(attribute.type);
  if (!type) return 'values';
  const parsed = type.configSchema.safeParse(attribute.config);
  if (!parsed.success) return 'values';
  const readable = column.samples.every(sample => {
    try {
      if (column.value_map !== null) {
        const cells = attribute.type === 'multi_select' ? sample.split('|') : [sample];
        return cells.every(cell => Object.hasOwn(column.value_map!, cell.trim()));
      }
      const value = cellToValue({ type: attribute.type, config: parsed.data }, sample);
      type.validate(value, parsed.data, { rule: () => undefined });
      return true;
    } catch {
      return false;
    }
  });
  if (readable) return null;
  return attribute.type === 'measurement' ? 'needs_unit' : 'values';
};

/**
 * The codes of the attributes that records created in the family have. Null when the type or the
 * family is not in the model, which the import of the model reports.
 */
const attributesOfNewRecords = (
  create: { entity_type: string; family: string },
  types: readonly ModelItem<'entity_types'>[],
  families: readonly ModelItem<'families'>[],
  attributes: readonly ModelItem<'attributes'>[]
): ReadonlySet<string> | null => {
  const type = types.find(other => other.code === create.entity_type);
  const family = families.find(
    f => f.entity_type === create.entity_type && f.code === create.family
  );
  // A new type gets its default family when it is created, so the model may not have it yet
  if (!type || (!family && create.family !== 'default')) return null;
  const memberships = attributes.flatMap(({ code, groups }) =>
    groups.map(group => ({ attribute_id: code, group_id: group }))
  );
  return new Set(effectiveAttributeIds(type.base_groups, family?.groups ?? [], memberships));
};

/**
 * The model of the workspace with the draft added to it. The document has all that the workspace
 * has in the sections it carries, so that importing it changes nothing but what the draft adds.
 */
export const compileDraft = (current: ModelDocument, draft: ModelDraft) => {
  const problems: ModelProblem[] = [];
  const unmapped: UnmappedColumn[] = [];
  const types = structuredClone(current.entity_types ?? []);
  const families = structuredClone(current.families ?? []);
  const groups = structuredClone(current.attribute_groups ?? []);
  const attributes = structuredClone(current.attributes ?? []);
  const sources = structuredClone(current.import_sources ?? []);
  const familyKey = (item: { entity_type: string; code: string }) =>
    `${item.entity_type}/${item.code}`;
  const refuse = (section: ModelProblem['section'], key: string, message: string) => {
    problems.push({ section, key, message });
  };
  const missing = (section: ModelProblem['section'], key: string) =>
    refuse(section, key, 'It is no longer in the workspace');

  for (const { code, label, existing } of draft.entity_types) {
    const mine = types.find(type => type.code === code);
    if (existing) {
      if (!mine) missing('entity_types', code);
      continue;
    }
    if (mine) {
      refuse('entity_types', code, TAKEN);
      continue;
    }
    types.push({
      code,
      label,
      icon: null,
      sort_order: nextOrder(types),
      plugin: null,
      // As any new type, until roles are chosen for it
      asset_roles: [],
      can_be_categorized: false,
      base_groups: [],
      identifier_types: [],
      requirements: []
    });
  }

  for (const family of draft.families) {
    const key = familyKey(family);
    const mine = families.find(other => familyKey(other) === key);
    if (family.existing) {
      if (!mine) missing('families', key);
      continue;
    }
    if (mine) {
      refuse('families', key, TAKEN);
      continue;
    }
    families.push({
      entity_type: family.entity_type,
      code: family.code,
      label: family.label,
      sort_order: nextOrder(families.filter(f => f.entity_type === family.entity_type)),
      groups: [],
      requirements: []
    });
  }

  for (const group of draft.groups) {
    const mine = groups.find(other => other.code === group.code);
    if (group.existing) {
      if (!mine) {
        missing('attribute_groups', group.code);
        continue;
      }
    } else if (mine) {
      refuse('attribute_groups', group.code, TAKEN);
      continue;
    } else {
      groups.push({
        code: group.code,
        label: group.label,
        scope: { kind: 'global' },
        sort_order: nextOrder(groups),
        sources: null
      });
    }
    const type = types.find(other => other.code === group.entity_type);
    if (!type) {
      refuse(
        'attribute_groups',
        group.code,
        `The entity type '${group.entity_type}' is not part of the model`
      );
      continue;
    }
    if (type.plugin !== null) {
      refuse('entity_types', type.code, 'It comes from a plugin and cannot be extended');
      continue;
    }
    if (group.families.length === 0) {
      type.base_groups = union(type.base_groups, [group.code]);
      continue;
    }
    for (const code of group.families) {
      const family = families.find(f => f.entity_type === type.code && f.code === code);
      if (family) family.groups = union(family.groups, [group.code]);
      else {
        refuse(
          'attribute_groups',
          group.code,
          `The family '${type.code}/${code}' is not part of the model`
        );
      }
    }
  }

  for (const attribute of draft.attributes) {
    const { existing, ...definition } = attribute;
    const mine = attributes.find(other => other.code === attribute.code);
    if (existing) {
      if (!mine || mine.archived) missing('attributes', attribute.code);
      else mine.groups = union(mine.groups, attribute.groups);
      continue;
    }
    if (mine) {
      refuse('attributes', attribute.code, TAKEN);
      continue;
    }
    attributes.push({
      ...definition,
      scope: { kind: 'global' },
      scopable: false,
      overridable: false,
      sources: null,
      sort_order: nextOrder(attributes),
      archived: false
    });
  }

  const source = draft.import_source;
  if (source !== null) {
    const columns: SourceColumn[] = [];
    const targets = new Set<string>();
    const available =
      source.create && attributesOfNewRecords(source.create, types, families, attributes);
    for (const column of draft.columns) {
      if (column.column === source.match.column) continue;
      const attribute = attributes.find(a => a.code === column.attribute && !a.archived);
      const leaveOut = (reason: UnmappedColumn['reason']) =>
        unmapped.push({ column: column.column, reason });
      if (!attribute) {
        leaveOut('no_attribute');
        continue;
      }
      const problem = attribute.scopable ? 'values' : cellProblem(attribute, column);
      if (problem !== null) {
        leaveOut(problem);
        continue;
      }
      if (available !== null && !available.has(attribute.code)) {
        leaveOut('not_in_family');
        continue;
      }
      const locale = attribute.localizable ? column.locale! : '*';
      const target = `${attribute.code}/${locale}`;
      if (targets.has(target)) {
        leaveOut('duplicate');
        continue;
      }
      targets.add(target);
      columns.push({
        column: column.column,
        attribute: attribute.code,
        locale,
        catalog: '*',
        channel: '*',
        ...(column.value_map === null ? {} : { value_map: column.value_map })
      });
    }
    if (!draft.columns.some(column => column.column === source.match.column)) {
      refuse('import_sources', source.code, `The file has no column '${source.match.column}'`);
    } else if (sources.some(other => other.code === source.code)) {
      refuse('import_sources', source.code, TAKEN);
    } else if (columns.length === 0) {
      refuse('import_sources', source.code, 'None of the columns can be imported');
    } else {
      // Records it creates get their identifier, which their type has to take
      const system = source.match.system;
      const created = types.find(type => type.code === source.create?.entity_type);
      if (created && !created.identifier_types?.some(type => type.code === system)) {
        const code = identifierTypeCodeSchema.safeParse(system);
        if (!code.success) {
          refuse('import_sources', source.code, `'${system}': ${code.error.issues[0]!.message}`);
        }
        created.identifier_types = [
          ...(created.identifier_types ?? []),
          { code: system, label: system, format: 'text' }
        ];
      }
      sources.push({
        code: source.code,
        name: source.name,
        match: source.match,
        columns,
        create: source.create && { ...source.create, catalogs: [] }
      });
    }
  }

  const document: ModelDocument = {
    format: MODEL_FORMAT,
    version: MODEL_VERSION,
    attribute_groups: groups,
    attributes,
    entity_types: types,
    families,
    ...(source === null ? {} : { import_sources: sources })
  };
  return { document, problems, unmapped };
};
