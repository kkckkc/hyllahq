import type { PassportAccessLevel } from '@hyllahq/api-types/passportAccess';
import type { BatteryTemplateInput } from '@hyllahq/api-types/passportContract';
import {
  MODEL_FORMAT,
  MODEL_VERSION,
  type ModelDocument,
  type ModelItem
} from '@hyllahq/api-types/modelTransferContract';
import { NO_MAPPING_SETTINGS } from '@hyllahq/api-types/channelMappings';
import type { ModelProblem } from '../modelTransfer/diffModel';
import { nextOrder, union } from '../modelTransfer/modelItems';
import {
  attributeCodeOf,
  BATTERY_ATTRIBUTES,
  BATTERY_EV_GROUP,
  BATTERY_FAMILIES,
  BATTERY_GROUP,
  BATTERY_ITEM_GROUP,
  BATTERY_RESTRICTED_GROUP
} from './batteryTemplate';

type Input = Omit<BatteryTemplateInput, 'workspace'>;

/** The field of the passport that holds the GTIN, when an attribute for it is chosen. */
const GTIN_FIELD = 'gtin';

/**
 * The model of the workspace with a battery passport channel added to it. The document has all that
 * the workspace has in the sections it carries, so that importing it changes nothing else. What
 * an earlier use of the template made is used again.
 */
export const compileBatteryPassport = (current: ModelDocument, input: Input) => {
  const problems: ModelProblem[] = [];
  const refuse = (section: ModelProblem['section'], key: string, message: string) => {
    problems.push({ section, key, message });
  };
  const groups = structuredClone(current.attribute_groups ?? []);
  const attributes = structuredClone(current.attributes ?? []);
  const families = structuredClone(current.families ?? []);
  const channels = structuredClone(current.channels ?? []);
  const { channel, categories } = input;

  const type = current.entity_types?.find(item => item.code === input.entity_type);
  if (!type) refuse('entity_types', input.entity_type, 'It is not in the workspace');
  else if (type.plugin !== null) {
    refuse('entity_types', type.code, 'It comes from a plugin and cannot be extended');
  }
  if (channels.some(item => item.code === channel.code)) {
    refuse('channels', channel.code, 'The workspace already has a channel with this code');
  }

  const wanted = BATTERY_ATTRIBUTES.filter(
    attribute =>
      (attribute.access === undefined || input.include_restricted) &&
      categories.some(category => attribute.needs[category] !== 'absent')
  );
  // What not every category has is in a group of its own, so that the others do not show it
  const groupOf = (attribute: (typeof wanted)[number]) => {
    if (attribute.access !== undefined) return BATTERY_RESTRICTED_GROUP;
    return Object.values(attribute.needs).every(need => need !== 'absent')
      ? BATTERY_GROUP
      : BATTERY_EV_GROUP;
  };
  const restricted = input.include_restricted ? [BATTERY_RESTRICTED_GROUP] : [];
  const groupsWanted = [
    BATTERY_GROUP,
    BATTERY_ITEM_GROUP,
    ...(categories.includes('ev') ? [BATTERY_EV_GROUP] : []),
    ...restricted
  ];
  for (const group of groupsWanted) {
    if (groups.some(item => item.code === group.code)) continue;
    groups.push({
      ...group,
      scope: { kind: 'global' },
      sort_order: nextOrder(groups),
      sources: null
    });
  }

  for (const attribute of wanted) {
    const code = attributeCodeOf(attribute);
    const inGroups = [
      groupOf(attribute).code,
      ...(attribute.item ? [BATTERY_ITEM_GROUP.code] : [])
    ];
    const localizable = attribute.localizable ?? false;
    const mine = attributes.find(item => item.code === code);
    if (mine) {
      if (mine.archived) refuse('attributes', code, 'It is archived; restore it first');
      else if (mine.type !== attribute.type) {
        refuse('attributes', code, `It exists as ${mine.type}, not ${attribute.type}`);
      } else if (mine.localizable !== localizable || mine.scopable) {
        refuse('attributes', code, 'It exists with other locale or scope settings');
      } else mine.groups = union(mine.groups, inGroups);
      continue;
    }
    attributes.push({
      code,
      label: attribute.label,
      description: attribute.description,
      type: attribute.type,
      config: attribute.config,
      scope: { kind: 'global' },
      localizable,
      scopable: false,
      key_attribute: false,
      overridable: false,
      sources: null,
      sort_order: nextOrder(attributes),
      archived: false,
      groups: inGroups
    });
  }

  const gtin = input.gtin_attribute;
  if (gtin !== null) {
    const mine = attributes.find(item => item.code === gtin);
    if (mine?.type !== 'text' || mine.archived || mine.scopable || mine.localizable) {
      refuse('attributes', gtin, 'It is not a text attribute without scopes or locales');
    } else if (!mine.groups.some(group => type?.base_groups.includes(group))) {
      // Batteries can only have a GTIN when their families have the attribute
      mine.groups = union(mine.groups, [BATTERY_GROUP.code]);
    }
  }

  for (const category of categories) {
    const { code, label } = BATTERY_FAMILIES[category];
    let family = families.find(
      item => item.entity_type === input.entity_type && item.code === code
    );
    if (!family) {
      family = {
        entity_type: input.entity_type,
        code,
        label,
        sort_order: nextOrder(families.filter(item => item.entity_type === input.entity_type)),
        groups: [],
        requirements: []
      };
      families.push(family);
    }
    family.groups = union(family.groups, [
      BATTERY_GROUP.code,
      ...(category === 'ev' ? [BATTERY_EV_GROUP.code] : []),
      ...restricted.map(group => group.code)
    ]);
    family.requirements.push(
      ...wanted
        .filter(attribute => attribute.needs[category] === 'required')
        .map(attribute => ({ channel: channel.code, attribute: attributeCodeOf(attribute) }))
    );
  }

  const mapping = (
    attribute: string,
    target_field: string,
    passport_access: PassportAccessLevel = 'public'
  ): ModelItem<'channels'>['mappings'][number] => ({
    ...NO_MAPPING_SETTINGS,
    attribute,
    target_field,
    passport_access
  });
  const templateCodes = new Set(wanted.map(attributeCodeOf));
  channels.push({
    code: channel.code,
    label: channel.label,
    catalog: channel.catalog_code,
    locales: channel.locale_codes,
    category_trees: [],
    requires_category: false,
    syndication_level: null,
    currencies: [],
    mappings: [
      ...(gtin === null || templateCodes.has(gtin) ? [] : [mapping(gtin, GTIN_FIELD)]),
      ...wanted.map(attribute =>
        mapping(attributeCodeOf(attribute), attribute.field, attribute.access)
      )
    ],
    templates: [],
    content_generation: null,
    assets: { video: 'file', document: 'file', renditions: [], rules: [] }
  });

  const document: ModelDocument = {
    format: MODEL_FORMAT,
    version: MODEL_VERSION,
    attribute_groups: groups,
    attributes,
    families,
    channels
  };
  return { document, problems };
};
