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
import { MoveButtons, MoveStatus } from '../lib/MoveButtons';
import { type Direction, useRowMoves } from '../lib/useRowMoves';
import { groupAttributes, hasRequirement, moveId, toggleRequirement } from './entityTypeDraft';
import styles from './EntityTypesPage.module.css';

/**
 * A table of the attributes under their groups, with one column per channel to say whether the
 * attribute is required there. Requirements inherited from the entity type are shown checked and
 * locked, since a family can tighten a requirement but never loosen it. With `onGroupsReorder` the
 * group headings have buttons that move the group.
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
  reorderDisabled = false,
  onGroupsReorder,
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
  reorderDisabled?: boolean;
  /** Called with the ids of all groups in their new order */
  onGroupsReorder?: ((ids: string[]) => void) | undefined;
  onChange: (requirements: Requirement[]) => void;
}) => {
  const { container, status, moved } = useRowMoves(groups.map(group => group.id));

  if (channels.length === 0 && extraColumns.length === 0)
    return <span className={styles.muted}>{t('entities.noChannelsYet')}</span>;
  if (attributes.length === 0)
    return <span className={styles.muted}>{t('common.noAttributesYet')}</span>;

  const reorderable = onGroupsReorder !== undefined && groups.length > 1;
  const listed = groupAttributes(attributes, groups);
  // A group without attributes has a place in the order too, so it is listed when that can change
  const sections = reorderable
    ? [
        ...groups.map(
          group =>
            listed.find(section => section.group?.id === group.id) ?? { group, attributes: [] }
        ),
        ...listed.filter(section => section.group === null)
      ]
    : listed;

  const move = (group: AttributeGroup, direction: Direction) => {
    const ids = groups.map(other => other.id);
    const toIndex = ids.indexOf(group.id) + (direction === 'up' ? -1 : 1);
    moved(
      group.id,
      direction,
      t('entities.groupMoved', {
        group: group.label,
        position: toIndex + 1,
        total: ids.length
      })
    );
    onGroupsReorder?.(moveId(ids, group.id, toIndex));
  };

  const table = (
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
      <TableBody ref={container}>
        {sections.flatMap(({ group, attributes: members }) => [
          <TableRow
            key={`group-${group?.id ?? 'none'}`}
            className={`${styles.plainRow} ${styles.groupHeading}`}
            data-move-id={group?.id}
          >
            <TableCell
              colSpan={channels.length + extraColumns.length + 1}
              className={styles.groupRow}
            >
              <div className={styles.groupRowContent}>
                {group?.label ?? t('common.noGroup')}
                {reorderable && group !== null && (
                  <MoveButtons
                    upLabel={t('entities.moveGroupUp', { group: group.label })}
                    downLabel={t('entities.moveGroupDown', { group: group.label })}
                    first={group.id === groups[0]?.id}
                    last={group.id === groups.at(-1)?.id}
                    disabled={reorderDisabled}
                    onMove={direction => move(group, direction)}
                  />
                )}
              </div>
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

  return (
    <>
      {table}
      {reorderable && <MoveStatus>{status}</MoveStatus>}
    </>
  );
};
