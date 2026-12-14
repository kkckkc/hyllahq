import { t } from '../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { Input } from '@hyllahq/components/Input';
import { Switch } from '@hyllahq/components/Switch';
import { useQuery } from '@tanstack/react-query';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { asList, isEmptyDraft } from './drafts';
import { defineWidget, type InputProps, type SettingsProps } from './widget';

type Config = Extract<Attribute, { type: 'entity_reference' }>['config'];

// Records are referred to by id; several are separated with commas
const ValueField = ({ attribute, draft, disabled, onChange }: InputProps) =>
  draft.kind !== 'list' ? null : (
    <Input
      aria-label={attribute.label}
      disabled={disabled}
      placeholder={
        attribute.type === 'entity_reference' && attribute.config.multiple
          ? t('attributeTypes.recordIdsSeparatedByCommas')
          : t('attributeTypes.recordId')
      }
      value={draft.items.join(', ')}
      onChange={event =>
        onChange({
          kind: 'list',
          items: event.target.value
            .split(',')
            .map(item => item.trim())
            .filter(item => item !== '')
        })
      }
    />
  );

const Settings = ({ draft, editing, change }: SettingsProps) => {
  const workspace = useWorkspaceId();
  const { data: entityTypes = [] } = useQuery(entityTypesQuery(workspace));
  return (
    <>
      <fieldset>
        <legend>{t('attributeTypes.allowedEntityTypes')}</legend>
        {entityTypes.map(entityType => (
          <label key={entityType.code} style={{ display: 'block' }}>
            <input
              type="checkbox"
              checked={draft.entityTypes.includes(entityType.code)}
              onChange={event =>
                change({
                  entityTypes: event.target.checked
                    ? [...draft.entityTypes, entityType.code]
                    : draft.entityTypes.filter(code => code !== entityType.code)
                })
              }
            />{' '}
            {entityType.label}
          </label>
        ))}
      </fieldset>
      <Switch
        checked={draft.multiple}
        disabled={editing}
        onCheckedChange={multiple => change({ multiple })}
      >
        {t('attributeTypes.allowSeveralEntities')}
      </Switch>
    </>
  );
};

export const entityReferenceWidget = defineWidget<Config>({
  Input: ValueField,
  draftFrom: value => ({ kind: 'list', items: asList(value) }),
  valueFrom: (draft, { multiple }) =>
    draft.kind !== 'list' ? undefined : multiple ? draft.items : draft.items[0],
  isEmpty: isEmptyDraft,
  settings: {
    fromConfig: config => ({ entityTypes: config.entity_types, multiple: config.multiple }),
    toConfig: draft => ({ entity_types: draft.entityTypes, multiple: draft.multiple }),
    Component: Settings
  },
  sample: () => ['Fjäll Hood Liner', '']
});
