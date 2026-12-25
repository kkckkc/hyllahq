import { t } from '../i18n/i18n';
import type { Attribute, AttributeGroup } from '@hyllahq/api-types/attributesContract';
import type { Requirement } from '@hyllahq/api-types/requirementsContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import type { ReactNode } from 'react';
import { groupAttributes, hasRequirement, toggleRequirement } from './entityTypeDraft';
import styles from './EntityTypesPage.module.css';

/**
 * A table of the attributes under their groups, with one column per channel to say whether the
 * attribute is required there. Requirements inherited from the entity type are shown checked and
 * locked, since a family can tighten a requirement but never loosen it.
 */
export const RequirementsEditor = ({
  attributes,
  groups,
  channels,
  value,
  inherited = [],
  editable,
  disabledIds = [],
  extraColumns = [],
  onChange
}: {
  attributes: Attribute[];
  /** The groups the attributes are listed under, in order */
  groups: AttributeGroup[];
  channels: { code: string; label: string }[];
  value: Requirement[];
  inherited?: Requirement[];
  editable: boolean;
  /** Attributes that cannot be required, such as hidden ones; they are shown muted */
  disabledIds?: readonly string[];
  /** Columns between the attribute and the channels */
  extraColumns?: {
    header: string;
    render: (attribute: Attribute) => ReactNode;
  }[];
  onChange: (requirements: Requirement[]) => void;
}) => {
  if (channels.length === 0 && extraColumns.length === 0)
    return <span className={styles.muted}>{t('entities.noChannelsYet')}</span>;
  if (attributes.length === 0)
    return <span className={styles.muted}>{t('common.noAttributesYet')}</span>;

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('common.attribute')}</TableHead>
          {extraColumns.map(column => (
            <TableHead key={column.header}>{column.header}</TableHead>
          ))}
          {channels.map(channel => (
            <TableHead key={channel.code} className={styles.channelColumn}>
              {channel.label}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {groupAttributes(attributes, groups).flatMap(({ group, attributes: members }) => [
          <TableRow
            key={`group-${group?.id ?? 'none'}`}
            className={`${styles.plainRow} ${styles.groupHeading}`}
          >
            <TableCell
              colSpan={channels.length + extraColumns.length + 1}
              className={styles.groupRow}
            >
              {group?.label ?? t('common.noGroup')}
            </TableCell>
          </TableRow>,
          ...members.map(attribute => (
            <TableRow key={attribute.id} className={styles.plainRow}>
              <TableCell>
                <span
                  className={`${styles.name} ${disabledIds.includes(attribute.id) ? styles.muted : ''}`}
                >
                  {attribute.label}
                  <span className={styles.code}>{attribute.code}</span>
                </span>
              </TableCell>
              {extraColumns.map(column => (
                <TableCell key={column.header}>{column.render(attribute)}</TableCell>
              ))}
              {channels.map(channel => {
                const key = {
                  channel: channel.code,
                  attribute_id: attribute.id
                };
                const locked = hasRequirement(inherited, key);
                return (
                  <TableCell key={channel.code} className={styles.channelColumn}>
                    <Checkbox
                      aria-label={t('entities.isRequiredIn', {
                        attribute: attribute.label,
                        channel: channel.label
                      })}
                      checked={locked || hasRequirement(value, key)}
                      disabled={locked || !editable || disabledIds.includes(attribute.id)}
                      onCheckedChange={() => onChange(toggleRequirement(value, key))}
                    />
                  </TableCell>
                );
              })}
            </TableRow>
          ))
        ])}
      </TableBody>
    </Table>
  );
};
