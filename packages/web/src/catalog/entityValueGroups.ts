import { t } from '../i18n/i18n';
import type { Attribute, AttributeGroup } from '@hyllahq/api-types/attributesContract';

export type ValueSection = {
  id: string;
  label: string;
  attributes: Attribute[];
};

const OTHER = 'other';

/**
 * The attributes of a family arranged by attribute group. The groups of the family come first, in
 * its order, then any others the attributes are in, in the order of the workspace. An attribute in
 * several groups is listed in each; the ones without a group end up in a last section.
 */
export const groupAttributes = (
  attributeIds: string[],
  attributes: Attribute[],
  groups: AttributeGroup[],
  /** The ids of the groups of the family, in the order it shows them */
  groupOrder: readonly string[]
): ValueSection[] => {
  const wanted = new Set(attributeIds);
  const inFamily = attributes
    .filter(attribute => wanted.has(attribute.id) && !attribute.archived)
    .sort((a, b) => a.sort_order - b.sort_order || a.label.localeCompare(b.label));

  const placeOf = new Map(groupOrder.map((id, index) => [id, index]));
  const place = (group: AttributeGroup) => placeOf.get(group.id) ?? groupOrder.length;
  const sections: ValueSection[] = [...groups]
    .sort(
      (a, b) => place(a) - place(b) || a.sort_order - b.sort_order || a.label.localeCompare(b.label)
    )
    .map(group => ({
      id: group.id,
      label: group.label,
      attributes: inFamily.filter(attribute => attribute.group_ids.includes(group.id))
    }));

  const known = new Set(groups.map(group => group.id));
  const ungrouped = inFamily.filter(
    attribute => !attribute.group_ids.some(groupId => known.has(groupId))
  );
  if (ungrouped.length > 0)
    sections.push({ id: OTHER, label: t('catalog.other2'), attributes: ungrouped });

  return sections.filter(section => section.attributes.length > 0);
};
