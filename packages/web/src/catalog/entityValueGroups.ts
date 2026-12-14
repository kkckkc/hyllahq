import { t } from '../i18n/i18n';
import type { Attribute, AttributeGroup } from '@hyllahq/api-types/attributesContract';

export type ValueSection = {
  id: string;
  label: string;
  attributes: Attribute[];
};

const OTHER = 'other';

/**
 * The attributes of a family arranged by attribute group, in group order. An attribute in several
 * groups is listed in each; the ones without a group end up in a last section.
 */
export const groupAttributes = (
  attributeIds: string[],
  attributes: Attribute[],
  groups: AttributeGroup[]
): ValueSection[] => {
  const wanted = new Set(attributeIds);
  const inFamily = attributes
    .filter(attribute => wanted.has(attribute.id) && !attribute.archived)
    .sort((a, b) => a.sort_order - b.sort_order || a.label.localeCompare(b.label));

  const sections: ValueSection[] = [...groups]
    .sort((a, b) => a.sort_order - b.sort_order || a.label.localeCompare(b.label))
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
