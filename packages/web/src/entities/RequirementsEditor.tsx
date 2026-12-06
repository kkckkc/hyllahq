import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { Requirement } from '@hyllahq/api-types/requirementsContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { hasRequirement, toggleRequirement } from './entityTypeDraft';
import styles from './EntityTypesPage.module.css';

/**
 * One checklist of attributes per channel. Requirements inherited from the entity type are shown
 * checked and locked, since a family can tighten a requirement but never loosen it.
 */
export const RequirementsEditor = ({
  attributes,
  channels,
  value,
  inherited = [],
  editable,
  onChange
}: {
  attributes: Attribute[];
  channels: { code: string; label: string }[];
  value: Requirement[];
  inherited?: Requirement[];
  editable: boolean;
  onChange: (requirements: Requirement[]) => void;
}) => {
  if (channels.length === 0) return <span className={styles.muted}>No channels yet.</span>;
  if (attributes.length === 0) return <span className={styles.muted}>No attributes yet.</span>;
  return (
    <div className={styles.requirements}>
      {channels.map(channel => (
        <div key={channel.code} className={styles.requirementChannel}>
          <strong>{channel.label}</strong>
          <div className={styles.checklist}>
            {attributes.map(attribute => {
              const key = { channel: channel.code, attribute_id: attribute.id };
              const locked = hasRequirement(inherited, key);
              return (
                <Checkbox
                  key={attribute.id}
                  checked={locked || hasRequirement(value, key)}
                  disabled={locked || !editable}
                  onCheckedChange={() => onChange(toggleRequirement(value, key))}
                >
                  {attribute.label}
                </Checkbox>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
};
