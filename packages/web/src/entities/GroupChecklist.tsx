import { t } from '../i18n/i18n';
import type { AttributeGroup } from '@hyllahq/api-types/attributesContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { toggleId } from './entityTypeDraft';
import styles from './EntityTypesPage.module.css';

export const GroupChecklist = ({
  groups,
  value,
  disabledIds = [],
  onChange
}: {
  groups: AttributeGroup[];
  value: string[];
  /** Groups that cannot be changed here, such as base groups shown in a family */
  disabledIds?: string[];
  onChange: (ids: string[]) => void;
}) => (
  <div className={styles.checklist}>
    {groups.length === 0 && (
      <span className={styles.muted}>{t('entities.noAttributeGroupsYet')}</span>
    )}
    {groups.map(group => {
      const locked = disabledIds.includes(group.id);
      return (
        <Checkbox
          key={group.id}
          checked={locked || value.includes(group.id)}
          disabled={locked}
          onCheckedChange={() => onChange(toggleId(value, group.id))}
        >
          {group.label}
        </Checkbox>
      );
    })}
  </div>
);
